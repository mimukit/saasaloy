import type { Writable } from "node:stream";

/**
 * Wait until the streams have handed every queued byte to the operating system.
 *
 * On a pipe, Node queues what the reader has not made room for, and `process.exit` drops
 * that queue. A reader that falls behind (a busy parent process, `| less`) then loses the
 * end of the report from a run that exits 0. A reader that is gone (`| head`) fails the
 * write instead, and that settles the wait too: nobody is left to read the rest.
 */
export async function flushOutput(
  streams: readonly Writable[] = [process.stdout, process.stderr]
): Promise<void> {
  await Promise.all(
    streams.map(
      (stream) =>
        new Promise<void>((resolve) => {
          // A failed write also emits `error`, which is fatal with no listener.
          stream.once("error", () => {
            resolve();
          });
          // Writes complete in order, so this callback runs after everything before it.
          stream.write("", () => {
            resolve();
          });
        })
    )
  );
}
