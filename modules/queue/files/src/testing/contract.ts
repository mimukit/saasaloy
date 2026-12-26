import { describe, expect, it, vi } from "vitest";
import { defineJob, defineQueue } from "../define";
import { QueueError } from "../provider";
import type { QueueEnv, QueueErrorCode, QueueProvider } from "../provider";

// The cases every `queue` provider passes, written once. Call it from a test file beside
// your provider, such as `src/providers/mine.contract.test.ts`:
//
// ```ts
// import { queueContract } from "../testing/contract";
// import { mine } from "./mine";
//
// queueContract("mine", () => mine());
// ```
//
// Pass `received` when the test can see what the service took, such as a fake binding or a
// local one. Without it the suite cannot tell a delivered job from a lost one, so it leaves
// those cases out.
//
// Each case drives the provider through `defineQueue`, so it sees what a route sees. Assert
// only what `provider.ts` promises here: a fact about one vendor (its batch size, its backoff)
// belongs in that provider's own test.
//
// This file ships only while the project's testing mode is on. Import it from test files.

/** One vendor failure, and what the provider must turn it into. */
export interface QueueVendorFailure<Answer = Error> {
  /** What happened, for the test name, such as "a full backlog". */
  name: string;
  /** What the vendor gives back, copied from a real failure. */
  answer: Answer;
  code: QueueErrorCode;
  retryable: boolean;
  /** Omit when the failure carries no code of the vendor's own. */
  providerCode?: string;
}

/** One job as the service holds it, or as it ran. */
export interface ReceivedJob {
  job: string;
  payload: unknown;
}

export interface QueueContractOptions<
  Provider extends QueueProvider = QueueProvider,
  Answer = Error,
> {
  /** The env the provider reads: its binding, its token. The suite sets `QUEUE_PROVIDER`. */
  env?: () => QueueEnv;
  /** Every job the service has taken so far. The suite waits up to 15 seconds for one. */
  received?: (provider: Provider) => ReceivedJob[] | Promise<ReceivedJob[]>;
  failures?: {
    /** A provider and env for which every vendor call fails with `answer`. */
    subject: (answer: Answer) => { provider: QueueProvider; env?: QueueEnv };
    recorded: QueueVendorFailure<Answer>[];
  };
}

const JOB = "contract-job";

/** More than one call takes on any service this contract knows. */
const MANY = 150;

const ARRIVES = { interval: 100, timeout: 15_000 };

/** Register the shared cases for one provider. */
export function queueContract<
  Provider extends QueueProvider = QueueProvider,
  Answer = Error,
>(
  name: string,
  makeProvider: () => Provider,
  options: QueueContractOptions<Provider, Answer> = {}
): void {
  const { failures, received } = options;

  function open() {
    const provider = makeProvider();
    const run = crypto.randomUUID();
    return {
      client: connect(provider, options.env?.()),
      run,
      /** This case's jobs. The service may still hold an earlier case's. */
      taken: async () =>
        ((await received?.(provider)) ?? []).filter(
          ({ payload }) => (payload as { run?: string }).run === run
        ),
    };
  }

  describe(`${name}: the queue provider contract`, () => {
    it("declares a name", () => {
      expect(makeProvider().name).toMatch(/^\S+$/);
    });

    it("accepts a job, a delayed job and a batch", async () => {
      const { client, run } = open();
      await expect(client.enqueue(JOB, { run })).resolves.toBeUndefined();
      await expect(
        client.enqueue(JOB, { run }, { delaySeconds: 1 })
      ).resolves.toBeUndefined();
      await expect(
        client.enqueueBatch([
          { job: JOB, payload: { run } },
          { job: JOB, options: { delaySeconds: 1 }, payload: { run } },
        ])
      ).resolves.toBeUndefined();
    });

    describe.runIf(received !== undefined)("what the service takes", () => {
      it("is the job's name and the whole payload", async () => {
        const { client, run, taken } = open();
        const payload = {
          list: [1, null, { deep: true }],
          run,
          text: 'quo"te নমস্কার 👋',
        };
        await client.enqueue(JOB, payload);
        await vi.waitFor(async () => {
          await expect(taken()).resolves.toMatchObject([{ job: JOB, payload }]);
        }, ARRIVES);
      }, 20_000);

      it("holds a delayed job too", async () => {
        const { client, run, taken } = open();
        await client.enqueue(JOB, { run }, { delaySeconds: 1 });
        await vi.waitFor(async () => {
          await expect(taken()).resolves.toHaveLength(1);
        }, ARRIVES);
      }, 20_000);

      it("holds every item of a long batch once", async () => {
        const { client, run, taken } = open();
        const wanted = Array.from({ length: MANY }, (_, index) => index);
        await client.enqueueBatch(
          wanted.map((index) => ({ job: JOB, payload: { index, run } }))
        );
        await vi.waitFor(async () => {
          const jobs = await taken();
          const found = jobs.map(
            ({ payload }) => (payload as { index: number }).index
          );
          expect(found.toSorted((a, b) => a - b)).toStrictEqual(wanted);
        }, ARRIVES);
      }, 20_000);
    });

    describe.runIf(options.env !== undefined)("without its env", () => {
      it("refuses the job and does not call it retryable", async () => {
        const client = connect(makeProvider(), {});
        for (const error of await failBoth(client)) {
          expect(error).toBeInstanceOf(QueueError);
          expect(error).toMatchObject({
            code: "provider_error",
            retryable: false,
          });
          // The provider's own refusal says what is missing. The core's wrapper does not.
          expect((error as QueueError).message).not.toMatch(
            /: enqueue(?:Batch)? failed$/
          );
        }
      });
    });

    if (failures !== undefined) {
      describe("vendor failures", () => {
        it.each(failures.recorded)(
          "maps $name to $code for one job and for a batch",
          async ({ answer, code, providerCode, retryable }) => {
            const { env, provider } = failures.subject(answer);
            const [one, batch] = await failBoth(connect(provider, env));
            for (const error of [one, batch]) {
              expect(error).toBeInstanceOf(QueueError);
              expect(error).toMatchObject({ code, retryable });
              expect((error as QueueError).providerCode).toBe(providerCode);
            }
            // The original stays reachable when the vendor's client threw one.
            if (answer instanceof Error) {
              expect((one as QueueError).cause).toBe(answer);
            }
            // Nothing was confirmed, so the caller sends both items again.
            expect((batch as QueueError).unsent).toStrictEqual([0, 1]);
          }
        );
      });
    }
  });
}

function connect(provider: QueueProvider, env: QueueEnv = {}) {
  return defineQueue({
    jobs: [defineJob({ handler: () => Promise.resolve(), name: JOB })],
    providers: [provider],
    schedules: [],
  }).create({ ...env, QUEUE_PROVIDER: provider.name });
}

/** What `enqueue` and `enqueueBatch` reject with. A call that resolves gives `undefined`. */
async function failBoth(client: ReturnType<typeof connect>) {
  const caught: unknown[] = [];
  for (const call of [
    () => client.enqueue(JOB, {}),
    () =>
      client.enqueueBatch([
        { job: JOB, payload: {} },
        { job: JOB, payload: {} },
      ]),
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
