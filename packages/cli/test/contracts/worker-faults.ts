// HTTP providers that are wrong only in the Workers runtime, for `faults.vitest.ts`. The
// suites bundle this file into a Worker, so it imports nothing.

const URL_OF_VENDOR = "https://vendor.example.test/";

/**
 * A provider whose every call sends one request with `redirect` set. `"error"` works in Node
 * and throws in Workers; `"follow"` sends the credential wherever a 3xx names.
 */
function sending(redirect: "error" | "follow", result: unknown) {
  const call = async () => {
    const response = await fetch(URL_OF_VENDOR, {
      body: "{}",
      headers: { "x-api-key": "secret" },
      method: "POST",
      redirect,
    });
    await response.text();
    return result;
  };
  return {
    create: call,
    get: call,
    name: "fault",
    receipts: call,
    send: call,
  };
}

const RESULT = {
  kind: "redirect",
  messageId: "msg_1",
  url: "https://pay.example.test/1",
};

export const refusesInWorkers = () => sending("error", RESULT);
export const followsRedirects = () => sending("follow", RESULT);
export const refusesReadsInWorkers = () => sending("error", null);
