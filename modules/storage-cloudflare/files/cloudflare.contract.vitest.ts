import type { R2Bucket } from "@cloudflare/workers-types";
import { openBindings } from "@repo/workers-testing";
import type { Bindings } from "@repo/workers-testing";
import { afterAll, beforeAll, describe } from "vitest";
import { storageContract } from "../testing/contract";
import { cloudflare } from "./cloudflare";

/**
 * The local bucket, as a Worker sees it. A binding that crosses into Node sends an object's
 * stream on the first look at `body`, and `text()` then finds it used. Inside a Worker both
 * work, so this reads the bytes once and builds each view from them.
 */
function asInWorker(bucket: R2Bucket) {
  const { head, list, put } = bucket;
  return {
    createMultipartUpload: bucket.createMultipartUpload,
    delete: bucket.delete,
    async get(key: string) {
      const object = await bucket.get(key);
      if (object === null) {
        return null;
      }
      const {
        customMetadata,
        httpEtag,
        httpMetadata,
        size,
        uploaded,
        key: name,
      } = object;
      const body = new Response(await object.arrayBuffer());
      return {
        arrayBuffer: () => body.arrayBuffer(),
        get body() {
          return body.body;
        },
        customMetadata,
        httpEtag,
        httpMetadata,
        key: name,
        size,
        text: () => body.text(),
        uploaded,
      };
    },
    head,
    list,
    put,
    resumeMultipartUpload: bucket.resumeMultipartUpload,
  };
}

describe("the cloudflare storage provider", () => {
  let bindings: Bindings;

  beforeAll(async () => {
    bindings = await openBindings({
      r2_buckets: [{ binding: "BUCKET", bucket_name: "contract" }],
    });
  }, 60_000);

  afterAll(async () => {
    await bindings?.close();
  });

  storageContract("cloudflare", () => cloudflare(), {
    env: () => ({ BUCKET: asInWorker(bindings.env.BUCKET as R2Bucket) }),
    failures: {
      // The binding's own words. R2 puts its code at the end of the message and nowhere else.
      recorded: [
        {
          answer: new Error(
            "get: The specified bucket does not exist. (10006)"
          ),
          code: "provider_error",
          name: "a bucket that does not exist",
          providerCode: "10006",
          retryable: false,
        },
        {
          answer: new Error(
            "put: We encountered an internal error. Please try again. (10001)"
          ),
          code: "provider_error",
          name: "a fault of R2's own",
          providerCode: "10001",
          retryable: true,
        },
        {
          answer: new Error("something odd"),
          code: "provider_error",
          name: "a failure with no code",
          retryable: false,
        },
      ],
      subject: (answer) => {
        const fail = () => Promise.reject(answer);
        return {
          env: {
            BUCKET: {
              delete: fail,
              get: fail,
              head: fail,
              list: fail,
              put: fail,
            },
          },
          provider: cloudflare(),
        };
      },
    },
    signingEnv: () => ({
      R2_ACCESS_KEY_ID: "test",
      R2_ACCOUNT_ID: "account",
      R2_BUCKET_NAME: "contract",
      R2_SECRET_ACCESS_KEY: "test",
    }),
  });
});
