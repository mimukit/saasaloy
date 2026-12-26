// The planted faults of the `logger` contract suite. See `prove.ts`.

import { vi } from "vitest";
import { consoleLogger } from "../../../../modules/logger-console/files/console.ts";
import type {
  LogEvent,
  LogProvider,
} from "../../../../modules/logger/files/src/provider.ts";
import { loggerContract } from "../../../../modules/logger/files/src/testing/contract.ts";
import { prove } from "./prove.ts";

const real = consoleLogger();
const plant = (write: LogProvider["write"]) => () =>
  loggerContract("fault", () => ({ name: "fault", write }));

prove("logger", () => loggerContract("good", consoleLogger), [
  [
    "declares a name",
    () => loggerContract("fault", () => ({ ...consoleLogger(), name: "" })),
  ],
  ["writes one record for a", plant(vi.fn())],
  [
    "keeps the time, the fields and the error",
    plant((env, { level, message }) =>
      real.write(env, { level, message } as LogEvent)
    ),
  ],
  [
    "returns nothing to wait for",
    plant((async (env, event) => {
      real.write(env, event);
    }) as LogProvider["write"]),
  ],
  [
    "leaves the event as it was",
    plant((env, event) => {
      event.fields.seen = true;
      real.write(env, event);
    }),
  ],
]);
