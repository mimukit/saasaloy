// Tests for the Worker-path upload checks. The cap, the signature and the key ownership
// are what stop a caller storing a 2 GB body, an HTML page named receipt.png, or a key
// from someone else's record.

import { describe, expect, it } from "vitest";
import { buildKey } from "./keys";
import { StorageError } from "./provider";
import { ownsKey, readLimited, sniffType } from "./upload";

/** A body with no Content-Length: the chunks arrive one by one. */
function chunked(...chunks: number[]): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      for (const size of chunks) {
        controller.enqueue(new Uint8Array(size).fill(7));
      }
      controller.close();
    },
  });
}

const bytes = (...values: number[]) => Uint8Array.from(values);
const text = (value: string) => new TextEncoder().encode(value);

const JPEG = bytes(0xff, 0xd8, 0xff, 0xe0, 0, 0x10);
const PNG = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0);
const WEBP = text("RIFF\0\0\0\0WEBPVP8 ");
const GIF = text("GIF89a\u0001\0");
const PDF = text("%PDF-1.7\n");

describe(readLimited, () => {
  it("returns every byte at or under the cap", async () => {
    const result = await readLimited(chunked(3, 4, 3), 10);

    expect(result?.byteLength).toBe(10);
    expect(result?.every((value) => value === 7)).toBeTruthy();
  });

  it("returns null past the cap, with no Content-Length to go on", async () => {
    await expect(readLimited(chunked(4, 4, 4), 10)).resolves.toBeNull();
  });

  it("cancels the stream at the cap instead of reading the rest", async () => {
    let pulled = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1;
        controller.enqueue(new Uint8Array(4));
      },
    });

    await expect(readLimited(endless, 10)).resolves.toBeNull();
    expect(pulled, `pulled ${pulled} chunks`).toBeLessThan(10);
  });

  it("reads a missing body as zero bytes", async () => {
    expect((await readLimited(null, 10))?.byteLength).toBe(0);
  });

  it("throws on a cap that is not a positive whole number", async () => {
    for (const cap of [Number.NaN, 0, -1, 1.5]) {
      await expect(readLimited(chunked(1), cap)).rejects.toThrow(RangeError);
    }
  });
});

describe(sniffType, () => {
  const all = [
    "image/jpeg",
    "image/png",
    "image/webp",
    "image/gif",
    "application/pdf",
  ] as const;

  it("names each signature it knows", () => {
    expect(sniffType(JPEG, all)).toStrictEqual({
      type: "image/jpeg",
      extension: "jpg",
    });
    expect(sniffType(PNG, all)).toStrictEqual({
      type: "image/png",
      extension: "png",
    });
    expect(sniffType(WEBP, all)).toStrictEqual({
      type: "image/webp",
      extension: "webp",
    });
    expect(sniffType(GIF, all)).toStrictEqual({
      type: "image/gif",
      extension: "gif",
    });
    expect(sniffType(PDF, all)).toStrictEqual({
      type: "application/pdf",
      extension: "pdf",
    });
  });

  it("refuses a PNG renamed .pdf when only PDF is allowed", () => {
    expect(sniffType(PNG, ["application/pdf"])).toBeNull();
  });

  it("refuses bytes with no known signature", () => {
    expect(sniffType(text("<html><body>"), all)).toBeNull();
    expect(sniffType(new Uint8Array(), all)).toBeNull();
  });
});

describe(ownsKey, () => {
  const parts = { tenantId: "u1", scope: "payment-receipts", id: "p1" };
  const own = buildKey({
    ...parts,
    filename: "0f8fad5b-d9cb-469f-a165-70867728950e.png",
  });

  it("accepts a key under the caller's own prefix", () => {
    expect(ownsKey(own, parts)).toBeTruthy();
  });

  it("refuses another tenant, another scope and another record", () => {
    expect(ownsKey(own, { ...parts, tenantId: "u2" })).toBeFalsy();
    expect(ownsKey(own, { ...parts, scope: "support" })).toBeFalsy();
    expect(ownsKey(own, { ...parts, id: "p2" })).toBeFalsy();
  });

  it("refuses a key that only shares a prefix with the record id", () => {
    const longer = buildKey({ ...parts, id: "p10", filename: "a.png" });

    expect(ownsKey(longer, parts)).toBeFalsy();
  });

  it("refuses a key with a traversal in it", () => {
    expect(
      ownsKey("t/u1/payment-receipts/p1/../../u2/x.png", parts)
    ).toBeFalsy();
    expect(ownsKey("t/u1/payment-receipts/p1/..", parts)).toBeFalsy();
  });

  it("applies the filename pattern when one is given", () => {
    const uuidImage = /^[a-f\d-]{36}\.(jpg|png|webp)$/;

    expect(ownsKey(own, parts, { filename: uuidImage })).toBeTruthy();

    const named = buildKey({ ...parts, filename: "my-receipt.png" });

    expect(ownsKey(named, parts, { filename: uuidImage })).toBeFalsy();
  });

  it("throws when the route passes parts that are not key segments", () => {
    expect(() => ownsKey(own, { ...parts, tenantId: "../u2" })).toThrow(
      expect.toSatisfy(
        (error) => error instanceof StorageError && error.code === "invalid_key"
      )
    );
  });
});
