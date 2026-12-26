import { Writable } from "node:stream";
import { describe, expect, it } from "vitest";
import { flushOutput } from "./flush-output.js";

describe(flushOutput, () => {
  it("waits for the writes a slow reader has not taken yet", async () => {
    const taken: string[] = [];
    const slow = new Writable({
      write(chunk: Buffer, _encoding, done) {
        setTimeout(() => {
          taken.push(chunk.toString());
          done();
        }, 5);
      },
    });
    slow.write("first");
    slow.write("last");

    await flushOutput([slow]);

    expect(taken.filter((chunk) => chunk !== "")).toStrictEqual([
      "first",
      "last",
    ]);
  });

  it("settles when the reader is gone", async () => {
    const closed = new Writable({
      write(_chunk, _encoding, done) {
        done(new Error("EPIPE"));
      },
    });

    await expect(flushOutput([closed])).resolves.toBeUndefined();
  });
});
