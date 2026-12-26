import { paymentContract } from "../testing/contract";
import { manual } from "./manual";

const wallet = { account: "01712345678", kind: "personal" } as const;

paymentContract(
  "manual",
  () =>
    manual({
      methods: {
        bank: {
          accountName: "Acme Ltd",
          accountNumber: "1234567890123",
          bankName: "City Bank",
          branch: "Gulshan",
        },
        bkash: wallet,
        cod: {},
        nagad: wallet,
        rocket: wallet,
      },
    }),
  {
    callbackPaths: ["ipn"],
    submissions: [
      {
        again: {
          amount: 49_900,
          senderAccount: "+8801812345678",
          transactionId: " 8n7a5d2k1p ",
        },
        input: {
          amount: 49_900,
          senderAccount: "01812345678",
          transactionId: "8N7A5D2K1P",
        },
        method: "bkash",
      },
      {
        again: {
          amount: 49_900,
          senderAccount: "9876 5432 1098",
          transactionId: "ft24123abc45",
        },
        input: {
          amount: 49_900,
          senderAccount: "987654321098",
          transactionId: "FT24123ABC45",
        },
        method: "bank",
      },
    ],
  }
);
