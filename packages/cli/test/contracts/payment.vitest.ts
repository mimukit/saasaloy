// The planted faults of the `payment` contract suite. See `prove.ts`.

import { manual } from "../../../../modules/payment-manual/files/manual.ts";
import { sslcommerz } from "../../../../modules/payment-sslcommerz/files/sslcommerz.ts";
import { PaymentError } from "../../../../modules/payment/files/src/provider.ts";
import type {
  CreateResult,
  PaymentProvider,
} from "../../../../modules/payment/files/src/provider.ts";
import { paymentContract } from "../../../../modules/payment/files/src/testing/contract.ts";
import type { PaymentContractOptions } from "../../../../modules/payment/files/src/testing/contract.ts";
import { prove, settle, WORKER_FAULTS } from "./prove.ts";
import type { Faults } from "./prove.ts";

const options: PaymentContractOptions = {
  callbackPaths: ["ipn"],
  env: () => ({
    SSLCOMMERZ_RECEIPT_EMAIL: "receipts@example.com",
    SSLCOMMERZ_STORE_ID: "test",
    SSLCOMMERZ_STORE_PASSWORD: "test",
  }),
  failures: [
    {
      answer: { body: "Bad Gateway", status: 502 },
      code: "provider_error",
      name: "a gateway fault",
      providerCode: "http_502",
      retryable: true,
    },
  ],
  http: {
    accepted: {
      body: {
        GatewayPageURL: "https://pay.example.test/1",
        status: "SUCCESS",
      },
    },
    worker: {
      make: (exports: { sslcommerz: typeof sslcommerz }) =>
        exports.sslcommerz(),
      module: new URL(
        "../../../../modules/payment-sslcommerz/files/sslcommerz.ts",
        import.meta.url
      ),
    },
  },
};
const real = sslcommerz();
const plant = (change: Partial<PaymentProvider>) => () =>
  paymentContract("fault", () => ({ ...real, ...change }), options);
const inWorker = (make: (exports: Faults) => unknown) => () =>
  paymentContract("fault", sslcommerz, {
    ...options,
    http: {
      ...(options.http as NonNullable<PaymentContractOptions["http"]>),
      worker: {
        make: make as (exports: object) => PaymentProvider,
        module: WORKER_FAULTS,
      },
    },
  });

prove("payment over http", () => paymentContract("good", sslcommerz, options), [
  ["declares a name", plant({ name: "one,two" })],
  [
    "lists each method once, with a label, and can take one of them",
    plant({
      methods: (env) => [...real.methods(env), ...real.methods(env)],
    }),
  ],
  [
    "lists its methods with no env, and does not throw",
    plant({
      methods: (env) => {
        if (env.SSLCOMMERZ_STORE_ID === undefined) {
          throw new PaymentError("provider_error", "no store");
        }
        return real.methods(env);
      },
    }),
  ],
  [
    "offers no method and refuses a payment",
    plant({
      methods: () => [{ available: true, id: "card", label: "Card" }],
    }),
  ],
  [
    "answers a next step for card",
    plant({
      create: async (env, input) => ({
        ...(await real.create(env, input)),
        kind: "redirect",
        url: "mailto:pay@example.test",
      }),
    }),
  ],
  [
    "moves no payment on a path it does not serve",
    plant({
      handleCallback: () =>
        Promise.resolve({
          kind: "event",
          outcome: { paymentId: "any", status: "successful" },
        }),
    }),
  ],
  [
    "reports no verdict from a forged request to ipn",
    plant({
      handleCallback: async (_env, request) => {
        const form = await request.formData();
        return {
          kind: "event",
          outcome: {
            paymentId: String(form.get("tran_id")),
            status: "successful",
          },
        };
      },
    }),
  ],
  [
    "turns a request that got no answer into a provider_error",
    plant({
      create: async (env, input) => {
        const { error, value } = await settle(() => real.create(env, input));
        if (value === undefined) {
          throw (error as PaymentError).cause ?? error;
        }
        return value;
      },
    }),
  ],
  [
    "maps a gateway fault to provider_error",
    plant({
      create: async (env, input) => {
        const { value } = await settle(() => real.create(env, input));
        if (value === undefined) {
          throw new PaymentError("provider_error", "it failed");
        }
        return value;
      },
    }),
  ],
  ["creates a payment", inWorker((exports) => exports.refusesInWorkers())],
  [
    "refuses a redirect and calls no other host",
    inWorker((exports) => exports.followsRedirects()),
  ],
]);

const manualOptions: PaymentContractOptions = {
  submissions: [
    {
      again: {
        amount: 1,
        senderAccount: "01812345678",
        transactionId: "8n7a5d2k1p",
      },
      input: {
        amount: 1,
        senderAccount: "01812345678",
        transactionId: "8N7A5D2K1P",
      },
      method: "bkash",
    },
  ],
};
const byHand = manual({
  methods: { bkash: { account: "01712345678", kind: "personal" } },
});
const plantByHand = (change: Partial<PaymentProvider>) => () =>
  paymentContract("fault", () => ({ ...byHand, ...change }), manualOptions);

prove(
  "payment by hand",
  () => paymentContract("good", () => byHand, manualOptions),
  [
    ["declares a name", plantByHand({ name: "" })],
    [
      "lists each method once, with a label, and can take one of them",
      plantByHand({ methods: () => [] }),
    ],
    [
      "lists its methods with no env, and does not throw",
      plantByHand({
        methods: (env) =>
          env.PAYMENT_PROVIDER === undefined ? [] : byHand.methods(env),
      }),
    ],
    [
      "answers a next step for bkash",
      plantByHand({
        create: () =>
          Promise.resolve({
            instructions: { fields: [] },
            kind: "instructions",
          }),
      }),
    ],
    [
      "gives one id for one bkash transaction, however it is typed",
      plantByHand({
        submit: (_env, _payment, { transactionId = "" }) =>
          Promise.resolve({
            transactionId,
            transactionIdNormalized: transactionId,
          }),
      }),
    ],
    [
      "refuses a submission with no transaction id",
      plantByHand({
        submit: () =>
          Promise.resolve({
            transactionId: "none",
            transactionIdNormalized: "NONE",
          }),
      }),
    ],
    [
      "moves no payment on a path it does not serve",
      plantByHand({
        handleCallback: () => Promise.reject(new Error("no callbacks")),
      }),
    ],
    [
      "records a refund and says so",
      plantByHand({
        refund: () =>
          Promise.reject(new PaymentError("provider_error", "by hand")),
      }),
    ],
  ]
);

// No shipped provider settles at create, so this one stands in: a method for each form of
// verdict the core takes.
const VERDICTS: Record<string, CreateResult> = {
  declined: {
    kind: "settled",
    outcome: { settledAmount: 0, status: "failed" },
  },
  voucher: {
    kind: "settled",
    outcome: {
      settledAmount: 100,
      status: "successful",
      transactionId: "v-1",
      transactionIdNormalized: "V-1",
    },
  },
  wallet: { kind: "settled", outcome: { status: "successful" } },
};
const atCreate: PaymentProvider = {
  create: (_env, { payment }) =>
    Promise.resolve(VERDICTS[payment.method] as CreateResult),
  methods: () =>
    Object.keys(VERDICTS).map((id) => ({ available: true, id, label: id })),
  name: "at-create",
  refund: () => Promise.resolve({}),
};
const plantAtCreate = (change: Partial<PaymentProvider>) => () =>
  paymentContract("fault", () => ({ ...atCreate, ...change }));
const answering = (result: CreateResult) =>
  plantAtCreate({ create: () => Promise.resolve(result) });
const receiving = (settledAmount: unknown) =>
  answering({
    kind: "settled",
    outcome: { settledAmount: settledAmount as number, status: "successful" },
  });

prove(
  "payment settled at create",
  () => paymentContract("good", () => atCreate),
  [
    ["declares a name", plantAtCreate({ name: " " })],
    [
      "lists each method once, with a label, and can take one of them",
      plantAtCreate({ methods: () => [] }),
    ],
    [
      "lists its methods with no env, and does not throw",
      plantAtCreate({
        methods: (env) =>
          env.PAYMENT_PROVIDER === undefined ? [] : atCreate.methods(env),
      }),
    ],
    [
      "answers a next step for wallet",
      answering({ kind: "settled" }),
      "settled with no outcome",
    ],
    ["answers a next step for voucher", receiving(10.5), "a part of a unit"],
    ["answers a next step for voucher", receiving(Number.NaN), "no number"],
    ["answers a next step for voucher", receiving(null), "null"],
    ["answers a next step for voucher", receiving("100"), "text"],
    ["answers a next step for voucher", receiving(-1), "less than nothing"],
    ["answers a next step for voucher", receiving(0), "a success for nothing"],
    [
      "answers a next step for voucher",
      answering({
        kind: "redirect",
        outcome: { settledAmount: 0, status: "successful" },
        url: "https://pay.example.test/1",
      }),
      "a wrong amount beside a redirect",
    ],
    [
      "answers a next step for declined",
      answering({
        kind: "settled",
        outcome: { settledAmount: -1, status: "failed" },
      }),
      "a failure below zero",
    ],
    [
      "records a refund and says so",
      plantAtCreate({
        refund: () => Promise.reject(new PaymentError("provider_error", "no")),
      }),
    ],
  ]
);
