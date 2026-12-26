/// <reference types="node" />
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createTestHarness } from "wrangler";
import { API_CONFIG, projectFile } from "./paths.ts";

// Run a provider in the real Workers runtime from a Vitest file, with no account and no
// network. The provider contract suites (`emailContract`, `kvContract`) use it.
//
// Node and Workers do not have the same `fetch`. Workers refuse `redirect: "error"` before a
// request leaves, and Node accepts it, so a provider can pass every test that stubs `fetch`
// and fail on each call after the deploy. This runs the provider's own code in workerd, the
// runtime Cloudflare deploys to, with the compatibility date and flags of `apps/api`.
//
// The runtime is Miniflare, started through Wrangler's `createTestHarness`. The harness
// passes each outbound `fetch` of the Worker to this process's `fetch`, and `stubVendor`
// replaces that one, so a recorded reply answers and nothing reaches the vendor.

/** One recorded vendor reply. A `body` that is not a string is sent as JSON. */
export interface VendorReply {
  /** Default 200. */
  status?: number;
  body?: unknown;
  headers?: Record<string, string>;
}

/** What a vendor call ends with: a reply, or the error `fetch` rejects with. */
export type VendorAnswer = VendorReply | Error;

/** One request a provider sent. */
export interface VendorRequest {
  method: string;
  url: string;
  /** Lower-case names. */
  headers: Record<string, string>;
  body: string;
}

/** One answer for every request, or a function of the request. */
export type VendorScript =
  VendorAnswer | ((request: VendorRequest) => VendorAnswer);

export interface VendorStub {
  /** Every request so far, in order. */
  requests: VendorRequest[];
  /** Put the real `fetch` back. */
  restore(): void;
}

/** Answer every `fetch` in this process, and in a Worker it started, from `script`. */
export function stubVendor(script: VendorScript): VendorStub {
  const original = globalThis.fetch;
  const requests: VendorRequest[] = [];

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const sent = new Request(input, init);
    const request: VendorRequest = {
      body: await sent.text(),
      headers: Object.fromEntries(sent.headers),
      method: sent.method,
      url: sent.url,
    };
    requests.push(request);
    const answer = typeof script === "function" ? script(request) : script;
    if (answer instanceof Error) {
      throw answer;
    }
    return toResponse(answer);
  }) as typeof fetch;

  return {
    requests,
    restore: () => {
      globalThis.fetch = original;
    },
  };
}

/**
 * Everything the requests carried, as text to search: each URL and body as sent, and again
 * with form encoding undone. It holds for a vendor that takes JSON, a form or a query string.
 */
export function requestText(requests: readonly VendorRequest[]): string {
  return requests
    .flatMap(({ body, url }) => [url, body])
    .flatMap((part) => [part, formDecoded(part)])
    .join("\n");
}

function formDecoded(text: string): string {
  try {
    return decodeURIComponent(text.replaceAll("+", " "));
  } catch {
    // A `%` that starts no escape: the text is not form-encoded.
    return "";
  }
}

/** A provider file, and how to build the provider from what it exports. */
export interface WorkerModule<Provider> {
  /** The provider's file: `new URL("resend.ts", import.meta.url)`. */
  module: URL;
  /**
   * Build the provider: `make: ({ resend }) => resend()`. It runs inside the Worker, so its
   * source is copied there: use its argument and nothing from the file around it.
   */
  // A method, so a caller can name the exports it uses in the parameter's type.
  make(exports: object): Provider;
}

/** A thrown error, as far as it survives the way out of the Worker. */
export interface WorkerFailure {
  name: string;
  message: string;
  code?: string;
  retryable?: boolean;
  providerCode?: string;
}

export interface WorkerResult<Output> {
  value?: Output;
  error?: WorkerFailure;
  requests: VendorRequest[];
}

export interface WorkerRunner<Input, Output> {
  /** Run the provider once on `input`, with the vendor answering from `script`. */
  call(input: Input, script: VendorScript): Promise<WorkerResult<Output>>;
  close(): Promise<void>;
}

/**
 * Start a Worker that holds one provider. `run` is copied into it as `make` is, and `input`
 * travels as JSON.
 */
export async function openWorker<Provider, Input, Output>(
  provider: WorkerModule<Provider>,
  run: (provider: Provider, input: Input) => Promise<Output>
): Promise<WorkerRunner<Input, Output>> {
  const server = await start(
    `import * as provided from ${JSON.stringify(projectFile(provider.module))};
const make = ${provider.make.toString()};
const run = ${run.toString()};
export default {
  async fetch(request) {
    try {
      const value = await run(make(provided), await request.json());
      return Response.json({ value });
    } catch (error) {
      const { code, message, name, providerCode, retryable } = error;
      return Response.json({ error: { code, message, name, providerCode, retryable } });
    }
  },
};`
  );

  return {
    async call(input, script) {
      const stub = stubVendor(script);
      try {
        const response = await server.fetch("/", {
          body: JSON.stringify(input),
          method: "POST",
        });
        const result = (await response.json()) as Omit<
          WorkerResult<Output>,
          "requests"
        >;
        return { ...result, requests: stub.requests };
      } finally {
        stub.restore();
      }
    },
    close: server.close,
  };
}

export interface Bindings {
  /** The Worker's `env`, with a working local binding for each entry of the config. */
  env: Record<string, unknown>;
  /** The body of every queue message the Worker has consumed so far. */
  consumed(): Promise<unknown[]>;
  close(): Promise<void>;
}

/**
 * Local bindings for a provider that takes one. `config` is the part of a `wrangler.jsonc`
 * that declares them: `{ r2_buckets: [{ binding: "BUCKET", bucket_name: "contract" }] }`.
 */
export async function openBindings(
  config: Record<string, unknown>
): Promise<Bindings> {
  const server = await start(
    `const bodies = [];
export default {
  async fetch() {
    return Response.json(bodies);
  },
  async queue(batch) {
    bodies.push(...batch.messages.map((message) => message.body));
  },
};`,
    config
  );
  return {
    close: server.close,
    consumed: async () => {
      const response = await server.fetch("/");
      return (await response.json()) as unknown[];
    },
    env: await server.env(),
  };
}

/**
 * The values of `names` from this process's environment, or `undefined` unless every one is
 * set. A contract suite calls the real vendor only with these, so a run with no secret makes
 * no network call.
 */
export function liveEnv(
  ...names: string[]
): Record<string, string> | undefined {
  const values: Record<string, string> = {};
  for (const name of names) {
    const value = process.env[name]?.trim();
    if (!value) {
      return undefined;
    }
    values[name] = value;
  }
  return values;
}

function toResponse({ body, headers, status = 200 }: VendorReply): Response {
  if (body === undefined) {
    return new Response(null, { headers, status });
  }
  return typeof body === "string"
    ? new Response(body, { headers, status })
    : Response.json(body, { headers, status });
}

// Read by Wrangler when it starts: no usage report, and no log file in the home folder.
process.env.WRANGLER_SEND_METRICS ??= "false";
process.env.WRANGLER_WRITE_LOGS ??= "false";

async function start(source: string, config: Record<string, unknown> = {}) {
  const dir = await mkdtemp(join(tmpdir(), "workers-testing-"));
  const main = join(dir, "worker.js");
  await writeFile(main, source);
  const harness = createTestHarness({
    root: dir,
    workers: [
      {
        config: {
          name: "provider-contract",
          ...config,
          ...(await compatibility()),
          main,
        },
      },
    ],
  });

  async function close(): Promise<void> {
    await harness.close();
    await rm(dir, { force: true, recursive: true });
  }

  try {
    await harness.listen();
  } catch (error) {
    await close();
    throw error;
  }
  return {
    close,
    env: async () =>
      (await harness.getWorker().getEnv()) as Record<string, unknown>,
    fetch: (path: string, init?: { body: string; method: string }) =>
      harness.fetch(path, init),
  };
}

/** The date and flags `apps/api` deploys with, so a test sees the runtime it will get. */
async function compatibility(): Promise<{
  compatibility_date: string;
  compatibility_flags: string[];
}> {
  const source = await readFile(API_CONFIG, "utf-8");
  const text = source.replaceAll(/^\s*\/\/.*$/gm, "");
  const date = /"compatibility_date":\s*"([^"]+)"/.exec(text)?.[1];
  if (date === undefined) {
    throw new Error(`${API_CONFIG} names no compatibility_date.`);
  }
  const flags = /"compatibility_flags":\s*\[([^\]]*)\]/.exec(text)?.[1] ?? "";
  return {
    compatibility_date: date,
    compatibility_flags: [...flags.matchAll(/"([^"]+)"/g)].map(
      ([, flag = ""]) => flag
    ),
  };
}
