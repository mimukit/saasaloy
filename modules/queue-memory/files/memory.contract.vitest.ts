import { vi } from "vitest";
import { queueContract } from "../testing/contract";
import { memory } from "./memory";

// The provider imports the barrel, whose job table can import anything in the project.
vi.mock(import("../jobs.generated"), () => ({ queueJobs: [] }));
vi.mock(import("../providers.generated"), () => ({ queueProviders: [] }));
vi.mock(import("../schedules.generated"), () => ({ queueSchedules: [] }));

queueContract("memory", () => memory(), {
  received: (provider) => provider.ran,
});
