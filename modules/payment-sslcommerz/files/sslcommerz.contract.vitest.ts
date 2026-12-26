import { paymentContract } from "../testing/contract";
import { sslcommerz } from "./sslcommerz";

paymentContract("sslcommerz", () => sslcommerz(), {
  callbackPaths: ["ipn", "return/success", "return/fail", "return/cancel"],
  env: () => ({
    SSLCOMMERZ_MODE: "sandbox",
    SSLCOMMERZ_RECEIPT_EMAIL: "receipts@example.com",
    SSLCOMMERZ_STORE_ID: "test",
    SSLCOMMERZ_STORE_PASSWORD: "test",
  }),
  failures: [
    {
      answer: {
        body: {
          failedreason: "Store Credential Error Or Store is De-active",
          status: "FAILED",
        },
      },
      code: "provider_error",
      name: "a wrong store password",
      providerCode: "FAILED",
      retryable: false,
    },
    {
      answer: { body: "<html>Bad Gateway</html>", status: 502 },
      code: "provider_error",
      name: "502 from the gateway",
      providerCode: "http_502",
      retryable: true,
    },
  ],
  http: {
    accepted: {
      body: {
        GatewayPageURL: "https://sandbox.sslcommerz.com/EasyCheckOut/testcde1",
        sessionkey: "SESSION1",
        status: "SUCCESS",
      },
    },
    worker: {
      make: (exports: { sslcommerz: typeof sslcommerz }) =>
        exports.sslcommerz(),
      module: new URL("sslcommerz.ts", import.meta.url),
    },
  },
  liveKeys: [
    "SSLCOMMERZ_STORE_ID",
    "SSLCOMMERZ_STORE_PASSWORD",
    "SSLCOMMERZ_RECEIPT_EMAIL",
  ],
});
