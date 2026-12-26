// The planted faults of the `storage` contract suite. See `prove.ts`.

import { memory as memoryStorage } from "../../../../modules/storage-memory/files/memory.ts";
import { StorageError } from "../../../../modules/storage/files/src/provider.ts";
import type {
  StorageEnv,
  StorageProvider,
} from "../../../../modules/storage/files/src/provider.ts";
import { storageContract } from "../../../../modules/storage/files/src/testing/contract.ts";
import type { StorageContractOptions } from "../../../../modules/storage/files/src/testing/contract.ts";
import { prove } from "./prove.ts";

/** The memory store, behind a key it needs, with links it can sign. */
function keyed(change: Partial<StorageProvider> = {}, failure?: Error) {
  const inner = memoryStorage();
  const guard =
    <Args extends [StorageEnv, ...unknown[]], Output>(
      call: (...args: Args) => Promise<Output>
    ) =>
    (...args: Args): Promise<Output> => {
      if (args[0].TOKEN === undefined) {
        throw new StorageError("provider_error", "TOKEN is not set");
      }
      if (failure !== undefined) {
        throw new StorageError("rate_limited", failure.message, {
          cause: failure,
          providerCode: "SLOW",
          retryable: true,
        });
      }
      return call(...args);
    };
  const sign =
    (method: "GET" | "PUT"): StorageProvider["presignGet"] =>
    (env, key, { expiresIn }) =>
      Promise.resolve(
        env.SIGNING_KEY === undefined
          ? undefined
          : {
              expiresAt: new Date(Date.now() + expiresIn * 1000),
              method,
              url: `https://vendor.example.test/${key}?signature=1`,
            }
      );
  return {
    ...inner,
    delete: guard(inner.delete),
    get: guard(inner.get),
    head: guard(inner.head),
    list: guard(inner.list),
    presignGet: sign("GET"),
    presignPut: sign("PUT"),
    put: guard(inner.put),
    ...change,
  } satisfies StorageProvider;
}
const optionsWith = (
  failing: (answer: Error) => StorageProvider
): StorageContractOptions => ({
  env: () => ({ TOKEN: "test" }),
  failures: {
    recorded: [
      {
        answer: new Error("slow down"),
        code: "rate_limited",
        name: "a rate limit",
        providerCode: "SLOW",
        retryable: true,
      },
    ],
    subject: (answer) => ({
      env: { TOKEN: "test" },
      provider: failing(answer),
    }),
  },
  signingEnv: () => ({ SIGNING_KEY: "test" }),
});
const options = optionsWith((answer) => keyed({}, answer));
const plant =
  (make: (inner: StorageProvider) => Partial<StorageProvider>) => () => {
    // One store for the suite, so a fault sees what the good half wrote.
    const inner = keyed();
    const faulty = { ...inner, ...make(inner) };
    storageContract("fault", () => faulty, options);
  };

prove("storage", () => storageContract("good", () => keyed(), options), [
  ["declares a name", plant(() => ({ name: "" }))],
  [
    "returns null for an object that was never written",
    plant((inner) => ({
      head: async (env, key) => {
        const found = await inner.head(env, key);
        if (found === null) {
          throw new StorageError("not_found", key);
        }
        return found;
      },
    })),
  ],
  [
    "describes the object it wrote",
    plant((inner) => ({
      put: (env, key, body) => inner.put(env, key, body),
    })),
  ],
  [
    "gives back every byte of",
    plant((inner) => ({
      put: (env, key, body, given) =>
        inner.put(
          env,
          key,
          ArrayBuffer.isView(body) ? (body.buffer as ArrayBuffer) : body,
          given
        ),
    })),
  ],
  [
    "gives the body as text and as a stream",
    plant((inner) => ({
      get: async (env, key) => {
        const found = await inner.get(env, key);
        return found === null ? null : { ...found, body: null };
      },
    })),
  ],
  [
    "replaces the object on a second write",
    plant((inner) => ({
      put: async (env, key, body, given) =>
        (await inner.head(env, key)) ?? inner.put(env, key, body, given),
    })),
  ],
  [
    "deletes an object, and deleting an absent one succeeds",
    plant((inner) => ({
      delete: async (env, key) => {
        if ((await inner.head(env, key)) === null) {
          throw new StorageError("not_found", key);
        }
        await inner.delete(env, key);
      },
    })),
  ],
  [
    "returns every object under a prefix, across pages, and no other",
    plant((inner) => ({
      list: async (env, given) => {
        const { objects } = await inner.list(env, given);
        return { objects, truncated: false };
      },
    })),
  ],
  [
    "ends on a prefix that matches nothing",
    plant((inner) => ({
      list: async (env, given) => ({
        ...(await inner.list(env, given)),
        cursor: "0",
        truncated: true,
      }),
    })),
  ],
  [
    "gives an upload and a download target with no signing key",
    plant(() => ({
      presignPut: () =>
        Promise.reject(new StorageError("provider_error", "no key")),
    })),
  ],
  [
    "signs a link to the object when it has a key",
    plant((inner) => ({
      presignGet: async (env, key, given) => {
        const signed = await inner.presignGet?.(env, key, given);
        return signed && { ...signed, url: "https://vendor.example.test/" };
      },
    })),
  ],
  [
    "joins the parts in part order",
    plant((inner) => ({
      completeMultipart: (env, upload, parts) =>
        inner.completeMultipart?.(env, upload, parts.toReversed()) ??
        Promise.reject(new Error("unreachable")),
    })),
  ],
  [
    "leaves no object after an abort",
    plant(() => ({ abortMultipart: () => Promise.resolve() })),
  ],
  [
    "refuses every call and does not call it retryable",
    plant(() => ({ head: () => Promise.resolve(null) })),
  ],
  [
    "maps a rate limit to rate_limited on every call",
    () =>
      storageContract(
        "fault",
        () => keyed(),
        optionsWith((answer) =>
          keyed({ list: () => Promise.reject(answer) }, answer)
        )
      ),
  ],
]);
