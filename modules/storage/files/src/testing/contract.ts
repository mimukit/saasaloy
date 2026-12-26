import { describe, expect, it } from "vitest";
import { defineStorage } from "../define";
import type { StorageClient } from "../define";
import { buildKey } from "../keys";
import { StorageError } from "../provider";
import type {
  StorageBody,
  StorageEnv,
  StorageErrorCode,
  StorageProvider,
} from "../provider";

// The cases every `storage` provider passes, written once. Call it from a test file beside
// your provider, such as `src/providers/mine.contract.test.ts`:
//
// ```ts
// import { storageContract } from "../testing/contract";
// import { mine } from "./mine";
//
// storageContract("mine", () => mine());
// ```
//
// Each case drives the provider through `defineStorage`, so it sees what a route sees. Assert
// only what `provider.ts` promises here: a fact about one vendor (its etag, its page size)
// belongs in that provider's own test.
//
// No case writes a `ReadableStream`: a provider may need its length first, as R2 does.
//
// This file ships only while the project's testing mode is on. Import it from test files.

/** One vendor failure, and what the provider must turn it into. */
export interface StorageVendorFailure<Answer = Error> {
  /** What happened, for the test name, such as "a missing bucket". */
  name: string;
  /** What the vendor gives back, copied from a real failure. */
  answer: Answer;
  code: StorageErrorCode;
  retryable: boolean;
  /** Omit when the failure carries no code of the vendor's own. */
  providerCode?: string;
}

export interface StorageContractOptions<Answer = Error> {
  /** The env the provider reads: its binding. The suite sets `STORAGE_PROVIDER`. */
  env?: () => StorageEnv;
  /** The env a provider that signs URLs signs with, on top of `env`. */
  signingEnv?: () => StorageEnv;
  failures?: {
    /** A provider and env for which every vendor call fails with `answer`. */
    subject: (answer: Answer) => {
      provider: StorageProvider;
      env?: StorageEnv;
    };
    recorded: StorageVendorFailure<Answer>[];
  };
}

/** S3 and R2 take no smaller part, except the last one. */
const PART_BYTES = 5 * 1024 * 1024;

/** More pages than any case needs, so a cursor that never advances fails, not hangs. */
const MAX_PAGES = 100;

/** Register the shared cases for one provider. */
export function storageContract<Answer = Error>(
  name: string,
  makeProvider: () => StorageProvider,
  options: StorageContractOptions<Answer> = {}
): void {
  const { failures } = options;
  const open = (extra: StorageEnv = {}) => ({
    prefix: newPrefix(),
    store: connect(makeProvider(), { ...options.env?.(), ...extra }),
  });
  const declared = makeProvider();

  describe(`${name}: the storage provider contract`, () => {
    it("declares a name", () => {
      expect(declared.name).toMatch(/^\S+$/);
    });

    describe("put, get, head and delete", () => {
      it("returns null for an object that was never written", async () => {
        const { prefix, store } = open();
        await expect(store.get(`${prefix}none`)).resolves.toBeNull();
        await expect(store.head(`${prefix}none`)).resolves.toBeNull();
      });

      it("describes the object it wrote", async () => {
        const { prefix, store } = open();
        const key = `${prefix}notes.txt`;
        const before = Date.now() - 5000;
        const wanted = {
          contentType: "text/plain",
          key,
          metadata: { owner: "user-1" },
          size: 5,
        };
        const written = await store.put(key, "hello", {
          contentType: "text/plain",
          metadata: { owner: "user-1" },
        });
        expect(written).toMatchObject(wanted);
        const found = await store.head(key);
        expect(found).toMatchObject(wanted);
        expect(found?.uploadedAt?.getTime() ?? Infinity).toBeGreaterThan(
          before
        );
        expect(found?.etag).toBe(written.etag);
      });

      const bytes = new Uint8Array([0, 255, 128, 10, 13, 0]);
      const bodies: [string, StorageBody, Uint8Array][] = [
        ["a string", "নমস্কার 👋", new TextEncoder().encode("নমস্কার 👋")],
        ["an ArrayBuffer", new Uint8Array(bytes).buffer, bytes],
        // A view into a larger buffer: a provider that stores `.buffer` stores its neighbours.
        ["a view", new Uint8Array(bytes).subarray(1, 4), bytes.slice(1, 4)],
        ["a Blob", new Blob([bytes]), bytes],
      ];
      it.each(bodies)(
        "gives back every byte of %s",
        async (_kind, body, want) => {
          const { prefix, store } = open();
          await store.put(`${prefix}bytes`, body);
          const found = await store.get(`${prefix}bytes`);
          expect(found?.size).toBe(want.byteLength);
          expect(
            new Uint8Array((await found?.arrayBuffer()) ?? new ArrayBuffer(0))
          ).toStrictEqual(want);
        }
      );

      it("gives the body as text and as a stream", async () => {
        const { prefix, store } = open();
        await store.put(`${prefix}text`, "hello");
        const first = await store.get(`${prefix}text`);
        await expect(first?.text()).resolves.toBe("hello");
        const second = await store.get(`${prefix}text`);
        await expect(new Response(second?.body).text()).resolves.toBe("hello");
      });

      it("replaces the object on a second write", async () => {
        const { prefix, store } = open();
        await store.put(`${prefix}twice`, "first");
        await store.put(`${prefix}twice`, "second");
        const found = await store.get(`${prefix}twice`);
        await expect(found?.text()).resolves.toBe("second");
      });

      it("deletes an object, and deleting an absent one succeeds", async () => {
        const { prefix, store } = open();
        await store.put(`${prefix}gone`, "here");
        await store.delete(`${prefix}gone`);
        await expect(store.head(`${prefix}gone`)).resolves.toBeNull();
        await expect(store.delete(`${prefix}gone`)).resolves.toBeUndefined();
      });
    });

    describe("list", () => {
      it("returns every object under a prefix, across pages, and no other", async () => {
        const { prefix, store } = open();
        const wanted = ["a", "b", "c", "d", "e"].map((id) => `${prefix}${id}`);
        for (const key of [...wanted, `${prefix.slice(0, -1)}x/near`]) {
          await store.put(key, key);
        }
        await expect(listAll(store, prefix)).resolves.toStrictEqual(wanted);
        await expect(listAll(store, prefix, 2)).resolves.toStrictEqual(wanted);
      });

      it("ends on a prefix that matches nothing", async () => {
        const { prefix, store } = open();
        const page = await store.list({ prefix });
        expect(page).toMatchObject({ objects: [], truncated: false });
        expect(page.cursor).toBeUndefined();
      });
    });

    describe("links", () => {
      it("gives an upload and a download target with no signing key", async () => {
        const { prefix, store } = open();
        const key = `${prefix}link.txt`;
        const soon = Date.now();
        const upload = await store.createUploadUrl(key, { expiresIn: 60 });
        const download = await store.createDownloadUrl(key, { expiresIn: 60 });
        expect(upload.method).toBe("PUT");
        expect(download.method).toBe("GET");
        for (const target of [upload, download]) {
          expect(target.url).toMatch(/\S/);
          expect(target.expiresAt.getTime()).toBeGreaterThan(soon);
        }
      });

      it.runIf(options.signingEnv !== undefined)(
        "signs a link to the object when it has a key",
        async () => {
          const { prefix, store } = open(options.signingEnv?.());
          const key = `${prefix}signed.txt`;
          const soon = Date.now();
          for (const [method, target] of [
            ["PUT", await store.createUploadUrl(key, { expiresIn: 60 })],
            ["GET", await store.createDownloadUrl(key, { expiresIn: 60 })],
          ] as const) {
            expect(target).toMatchObject({ direct: true, method });
            const url = new URL(target.url);
            expect(url.protocol).toBe("https:");
            expect(decodeURIComponent(url.pathname)).toContain(key);
            const life = target.expiresAt.getTime() - soon;
            expect(life).toBeGreaterThan(50_000);
            expect(life).toBeLessThan(120_000);
          }
        }
      );
    });

    describe.runIf(declared.createMultipartUpload !== undefined)(
      "multipart",
      () => {
        it("joins the parts in part order", async () => {
          const { prefix, store } = open();
          const key = `${prefix}parts.bin`;
          const upload = await store.createMultipartUpload(key, {
            contentType: "text/csv",
          });
          expect(upload.key).toBe(key);
          // The last part first, because a browser finishes them in any order.
          const last = await store.uploadPart(upload, 2, "tail");
          const first = await store.uploadPart(
            upload,
            1,
            new Uint8Array(PART_BYTES).fill(65)
          );
          expect([first.partNumber, last.partNumber]).toStrictEqual([1, 2]);

          const done = await store.completeMultipart(upload, [first, last]);
          expect(done).toMatchObject({ key, size: PART_BYTES + 4 });
          const found = await store.get(key);
          expect(found?.contentType).toBe("text/csv");
          const text = (await found?.text()) ?? "";
          expect(text.slice(-5)).toBe("Atail");
        }, 30_000);

        it("leaves no object after an abort", async () => {
          const { prefix, store } = open();
          const upload = await store.createMultipartUpload(`${prefix}dropped`);
          const part = await store.uploadPart(upload, 1, "part");
          await store.abortMultipart(upload);
          await expect(
            store.completeMultipart(upload, [part])
          ).rejects.toBeInstanceOf(StorageError);
          await expect(store.head(`${prefix}dropped`)).resolves.toBeNull();
        });
      }
    );

    describe.runIf(options.env !== undefined)("without its env", () => {
      it("refuses every call and does not call it retryable", async () => {
        for (const error of await failEach(connect(makeProvider(), {}))) {
          expect(error).toBeInstanceOf(StorageError);
          expect(error).toMatchObject({
            code: "provider_error",
            retryable: false,
          });
          // The provider's own refusal says what is missing. The core's wrapper does not.
          expect((error as StorageError).message).not.toMatch(/: \w+ failed$/);
        }
      });
    });

    if (failures !== undefined) {
      describe("vendor failures", () => {
        it.each(failures.recorded)(
          "maps $name to $code on every call",
          async ({ answer, code, providerCode, retryable }) => {
            const { env, provider } = failures.subject(answer);
            for (const error of await failEach(connect(provider, env))) {
              expect(error).toBeInstanceOf(StorageError);
              expect(error).toMatchObject({ code, retryable });
              expect((error as StorageError).providerCode).toBe(providerCode);
              // The original stays reachable when the vendor's client threw one.
              if (answer instanceof Error) {
                expect((error as StorageError).cause).toBe(answer);
              }
            }
          }
        );
      });
    }
  });
}

function connect(
  provider: StorageProvider,
  env: StorageEnv = {}
): StorageClient {
  return defineStorage({ providers: [provider] }).create({
    // The core signs its own proxy link when the provider signs none.
    STORAGE_URL_SECRET: "contract-secret-contract-secret-contract",
    ...env,
    STORAGE_PROVIDER: provider.name,
  });
}

/** The folder of one upload, as `buildKey` makes it, so an earlier case's objects stay out. */
function newPrefix(): string {
  return buildKey({
    filename: "x",
    id: crypto.randomUUID(),
    scope: "contract",
    tenantId: "contract",
  }).slice(0, -1);
}

/** Every key under `prefix`, in the order the pages gave them. */
async function listAll(
  store: StorageClient,
  prefix: string,
  limit?: number
): Promise<string[]> {
  const found: string[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const result = await store.list({
      prefix,
      ...(cursor === undefined ? {} : { cursor }),
      ...(limit === undefined ? {} : { limit }),
    });
    found.push(...result.objects.map(({ key }) => key));
    expect(result.cursor !== undefined).toBe(result.truncated);
    if (!result.truncated) {
      return found.toSorted();
    }
    ({ cursor } = result);
  }
  throw new Error(`list did not end in ${MAX_PAGES} pages`);
}

/** What each required call rejects with. A call that resolves gives `undefined`. */
async function failEach(store: StorageClient): Promise<unknown[]> {
  const caught: unknown[] = [];
  const prefix = newPrefix();
  const key = `${prefix}k`;
  for (const call of [
    () => store.put(key, "v"),
    () => store.get(key),
    () => store.head(key),
    () => store.delete(key),
    () => store.list({ prefix }),
  ]) {
    try {
      await call();
      caught.push(undefined);
    } catch (error) {
      caught.push(error);
    }
  }
  return caught;
}
