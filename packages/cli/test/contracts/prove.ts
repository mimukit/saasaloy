// The harness behind the fault files here (#245). Each one runs a provider contract suite once
// on a correct provider and once for each planted fault, and `scripts/contract-faults.test.ts`
// reads the report: every `fault | <suite> | <case>` group must fail at the case it names, and
// every case of a `good | <suite>` group must pass and must have a fault. So a case that can
// never fail does not stay in a suite.
//
// Most of these tests fail by design. `vitest.faults.config.ts` is the only run that collects
// them, and its name pattern runs one case in a `fault` group: the one the fault is for.

import { describe } from "vitest";
import type * as WorkerFaults from "./worker-faults.ts";

/** What `./worker-faults.ts` exports, for a `make` that builds one of them. */
export type Faults = typeof WorkerFaults;

export const WORKER_FAULTS = new URL("worker-faults.ts", import.meta.url);

/** One fault: the start of the title of the case that has to catch it, and the suite. */
export type Planted = [caseTitle: string, register: () => void];

export function prove(
  suite: string,
  good: () => void,
  faults: Planted[]
): void {
  describe(`good | ${suite}`, good);
  for (const [title, register] of faults) {
    describe(`fault | ${suite} | ${title}`, register);
  }
}

/** The answer of `call`, or what it threw. */
export async function settle<T>(call: () => Promise<T>) {
  try {
    return { value: await call() };
  } catch (error) {
    return { error };
  }
}
