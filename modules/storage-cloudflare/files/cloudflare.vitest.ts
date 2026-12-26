// Tests for the R2 provider: that reads and writes go through the binding, that
// presigning happens only when all four R2 API values are set, and that an R2 failure
// arrives as a `StorageError` with the raw code kept.
//
// The R2 binding is a fake object. `aws4fetch` is the real package, recorded: the mock
// notes each `sign` call and then lets the real client sign the URL.

import type * as Aws4fetch from "aws4fetch";
import { describe, expect, it, vi } from "vitest";
import { defineStorage } from "../define";
import { cloudflare } from "./cloudflare";
import { StorageError } from "../provider";
import type { StorageEnv } from "../provider";

const { signCalls } = vi.hoisted(() => ({
  signCalls: [] as { method: string; signQuery: boolean | undefined }[],
}));

vi.mock(import("aws4fetch"), async (importOriginal) => {
  const original = await importOriginal<typeof Aws4fetch>();
  return {
    ...original,
    AwsClient: class extends original.AwsClient {
      override sign(...args: Parameters<Aws4fetch.AwsClient["sign"]>) {
        const [input, init] = args;
        signCalls.push({
          method: input instanceof Request ? input.method : "GET",
          signQuery: init?.aws?.signQuery,
        });
        return super.sign(...args);
      }
    },
  };
});

const KEY = "t/t1/uploads/i1/notes.txt";

const API_CREDENTIALS = {
  R2_ACCESS_KEY_ID: "access-key-id",
  R2_ACCOUNT_ID: "acct123",
  R2_BUCKET_NAME: "app-storage",
  R2_SECRET_ACCESS_KEY: "secret-access-key",
};

/** An R2 object as the binding hands one back. */
function r2Object(overrides: Record<string, unknown> = {}) {
  return {
    customMetadata: undefined,
    httpEtag: '"abc123"',
    httpMetadata: { contentType: "text/plain" },
    key: KEY,
    size: 5,
    uploaded: new Date("2026-09-08T00:00:00.000Z"),
    ...overrides,
  };
}

/** A fake `BUCKET` binding that records calls instead of storing anything. */
function fakeBucket(overrides: Record<string, unknown> = {}) {
  const calls: { name: string; args: unknown[] }[] = [];
  const record =
    (name: string, result: unknown) =>
    (...args: unknown[]) => {
      calls.push({ args, name });
      return result;
    };

  return {
    calls,
    createMultipartUpload: record(
      "createMultipartUpload",
      Promise.resolve({ key: KEY, uploadId: "upload-1" })
    ),
    delete: record("delete", Promise.resolve()),
    get: record(
      "get",
      Promise.resolve({
        ...r2Object(),
        arrayBuffer: () => Promise.resolve(new ArrayBuffer(5)),
        body: null,
        text: () => Promise.resolve("hello"),
      })
    ),
    head: record("head", Promise.resolve(r2Object())),
    list: record(
      "list",
      Promise.resolve({
        cursor: "next-page",
        objects: [r2Object()],
        truncated: true,
      })
    ),
    put: record("put", Promise.resolve(r2Object())),
    resumeMultipartUpload(key: string, uploadId: string) {
      calls.push({ args: [key, uploadId], name: "resumeMultipartUpload" });
      return {
        abort: record("abort", Promise.resolve()),
        complete: record("complete", Promise.resolve(r2Object())),
        uploadPart: record(
          "uploadPart",
          Promise.resolve({ etag: "part-etag", partNumber: 1 })
        ),
      };
    },
    ...overrides,
  };
}

function envWith(extra: Record<string, unknown> = {}): StorageEnv {
  return {
    BUCKET: fakeBucket(),
    STORAGE_PROVIDER: "cloudflare",
    STORAGE_URL_SECRET: "test-secret-value-not-a-real-key",
    ...extra,
  };
}

function client(env: StorageEnv) {
  return defineStorage({ providers: [cloudflare()] }).create(env);
}

describe("cloudflare provider: the binding path", () => {
  it("names itself `cloudflare`, the value STORAGE_PROVIDER must hold", () => {
    expect(cloudflare().name).toBe("cloudflare");
  });

  it("puts through the binding, with the content type as http metadata", async () => {
    const bucket = fakeBucket();
    const env = envWith({ BUCKET: bucket });

    const written = await client(env).put(KEY, "hello", {
      contentType: "text/plain",
      metadata: { ownerId: "u1" },
    });

    expect(written.key).toBe(KEY);
    expect(written.size).toBe(5);
    expect(written.contentType).toBe("text/plain");

    const put = bucket.calls.find((call) => call.name === "put");

    expect(put?.args[2]).toStrictEqual({
      customMetadata: { ownerId: "u1" },
      httpMetadata: { contentType: "text/plain" },
    });
  });

  it("reads head, get, list and delete through the binding", async () => {
    const bucket = fakeBucket();
    const files = client(envWith({ BUCKET: bucket }));

    expect((await files.head(KEY))?.size).toBe(5);
    await expect((await files.get(KEY))?.text()).resolves.toBe("hello");

    const listed = await files.list({ limit: 10, prefix: "t/t1/" });

    expect(listed.truncated).toBeTruthy();
    expect(listed.cursor).toBe("next-page");
    expect(listed.objects.map((entry) => entry.key)).toStrictEqual([KEY]);

    await files.delete(KEY);

    expect(
      bucket.calls.map((call) => call.name).filter((name) => name !== "put")
    ).toStrictEqual(["head", "get", "list", "delete"]);
  });

  it("reads an absent object as null, not as an error", async () => {
    const env = envWith({
      BUCKET: fakeBucket({
        get: () => Promise.resolve(null),
        head: () => Promise.resolve(null),
      }),
    });

    await expect(client(env).head(KEY)).resolves.toBeNull();
    await expect(client(env).get(KEY)).resolves.toBeNull();
  });

  it("names the wrangler entry when the binding is missing", async () => {
    const env = envWith({ BUCKET: undefined });

    await expect(() => client(env).head(KEY)).rejects.toThrow(
      expect.toSatisfy(
        (error: unknown) =>
          error instanceof StorageError &&
          error.code === "provider_error" &&
          error.message.includes("r2_buckets") &&
          error.message.includes("BUCKET")
      )
    );
  });

  it("runs multipart through the binding's own multipart api", async () => {
    const bucket = fakeBucket();
    const files = client(envWith({ BUCKET: bucket }));

    const upload = await files.createMultipartUpload(KEY);

    expect(upload).toStrictEqual({ key: KEY, uploadId: "upload-1" });

    const part = await files.uploadPart(upload, 1, "hello");

    expect(part).toStrictEqual({ etag: "part-etag", partNumber: 1 });

    const completed = await files.completeMultipart(upload, [part]);

    expect(completed.key).toBe(KEY);

    await files.abortMultipart(upload);
    const complete = bucket.calls.find((call) => call.name === "complete");

    expect(complete?.args[0]).toStrictEqual([
      { etag: "part-etag", partNumber: 1 },
    ]);
    expect(bucket.calls.some((call) => call.name === "abort")).toBeTruthy();
  });
});

describe("cloudflare provider: error mapping", () => {
  // R2 reports a failure as an `Error` carrying a numeric `code` from the binding, a
  // name from the S3 API, or only a status.
  const cases: [string, Error, string, boolean][] = [
    [
      "a binding code for a missing key",
      Object.assign(new Error("The specified key does not exist. (10007)"), {
        code: 10_007,
      }),
      "not_found",
      false,
    ],
    [
      "a binding code for a missing bucket",
      Object.assign(new Error("The specified bucket does not exist. (10006)"), {
        code: 10_006,
      }),
      "provider_error",
      false,
    ],
    [
      "an S3 throttle",
      Object.assign(new Error("slow down"), { code: "SlowDown" }),
      "rate_limited",
      true,
    ],
    [
      "an oversize body",
      Object.assign(new Error("too big"), { code: "EntityTooLarge" }),
      "too_large",
      false,
    ],
    [
      "a bare 503",
      Object.assign(new Error("unavailable"), { status: 503 }),
      "provider_error",
      true,
    ],
  ];

  it("maps each R2 failure it knows onto a code, keeping the raw one", async () => {
    for (const [label, raw, code, retryable] of cases) {
      const env = envWith({
        BUCKET: fakeBucket({
          head: () => Promise.reject(raw),
        }),
      });

      await expect(() => client(env).head(KEY)).rejects.toThrow(
        expect.toSatisfy((error: unknown) => {
          expect.assert(error instanceof StorageError, label);
          expect(error.code, label).toBe(code);
          expect(error.retryable, label).toBe(retryable);
          expect.assert(error.providerCode, label);
          expect(error.cause, label).toBe(raw);

          return true;
        })
      );
    }
  });

  it("falls through an unknown failure to a non-retryable provider_error", async () => {
    const env = envWith({
      BUCKET: fakeBucket({
        head: () => Promise.reject(new Error("something new")),
      }),
    });

    await expect(() => client(env).head(KEY)).rejects.toThrow(
      expect.toSatisfy(
        (error: unknown) =>
          error instanceof StorageError &&
          error.code === "provider_error" &&
          error.retryable === false &&
          error.providerCode === undefined
      )
    );
  });
});

describe("cloudflare provider: presign or proxy", () => {
  it("signs a direct upload url when all four R2 API values are set", async () => {
    signCalls.length = 0;
    const target = await client(envWith(API_CREDENTIALS)).createUploadUrl(KEY, {
      contentType: "text/plain",
    });

    expect(target.direct).toBeTruthy();
    expect(target.method).toBe("PUT");

    const url = new URL(target.url);

    expect(url.host).toBe("acct123.r2.cloudflarestorage.com");
    expect(url.pathname).toBe(`/app-storage/${KEY}`);
    expect(url.searchParams.get("X-Amz-Signature")).toMatch(/^[0-9a-f]{64}$/);
    expect(url.searchParams.get("X-Amz-Expires")).toBe("300");

    // The header is deliberately unsigned: a signed content-type a browser normalizes
    // differently is a 403 the caller cannot fix.
    expect(target.headers).toStrictEqual({});
    expect(
      signCalls.map((call) => [call.method, call.signQuery])
    ).toStrictEqual([["PUT", true]]);
  });

  it("signs a direct download url with the one-hour default", async () => {
    const target = await client(envWith(API_CREDENTIALS)).createDownloadUrl(
      KEY
    );

    expect(target.direct).toBeTruthy();
    expect(new URL(target.url).searchParams.get("X-Amz-Expires")).toBe("3600");
  });

  it("signs a part url carrying the upload id and the part number", async () => {
    const signed = await cloudflare().presignPart?.(
      envWith(API_CREDENTIALS),
      { key: KEY, uploadId: "upload-1" },
      2,
      { expiresIn: 300 }
    );

    const url = new URL(signed?.url ?? "");

    expect(url.searchParams.get("uploadId")).toBe("upload-1");
    expect(url.searchParams.get("partNumber")).toBe("2");
  });

  it("falls back to the proxy when any one of the four is missing", async () => {
    for (const missing of Object.keys(API_CREDENTIALS)) {
      const partial = { ...API_CREDENTIALS, [missing]: undefined };
      const target = await client(envWith(partial)).createUploadUrl(KEY);

      expect(target.direct, missing).toBeFalsy();
      expect(target.url, missing).toMatch(/^\/storage\/objects\?token=/);
    }
  });

  it("returns undefined from presignPut, so the core knows to proxy", async () => {
    const signed = await cloudflare().presignPut?.(envWith(), KEY, {
      expiresIn: 300,
    });

    expect(signed).toBeUndefined();
  });
});
