import { describe, expect, it } from "vitest";
import {
  ABANDONED_AFTER_MS,
  runStorageSweep,
  setSweepRunner,
  sweep,
} from "./sweep";
import type { SweepPort, SweepRow } from "./sweep";

// The sweep over an in-memory port: which rows each pass asks for, and that an object goes
// before the row that names it.

const NOW = new Date("2026-06-15T04:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;

const row = (id: string): SweepRow => ({
  id,
  key: `t/default/${id}.txt`,
  tenantId: "default",
});

function port(rows: {
  abandoned?: SweepRow[];
  deleting?: SweepRow[];
  purgeable?: SweepRow[];
}) {
  const calls: string[] = [];
  const asked: Record<string, Date> = {};
  const record = (name: string) => (value: SweepRow | string) => {
    calls.push(`${name} ${typeof value === "string" ? value : value.id}`);
    return Promise.resolve();
  };
  const value: SweepPort = {
    forget: record("forget"),
    listAbandoned: (before) => {
      asked.abandoned = before;
      return Promise.resolve(rows.abandoned ?? []);
    },
    listDeleting: () => Promise.resolve(rows.deleting ?? []),
    listPurgeable: (before) => {
      asked.purgeable = before;
      return Promise.resolve(rows.purgeable ?? []);
    },
    markDeleted: record("markDeleted"),
    purge: record("purge"),
    purgeAfterDays: 30,
  };
  return { asked, calls, value };
}

describe(runStorageSweep, () => {
  it("deletes each object before it settles the row", async () => {
    const { calls, value } = port({
      abandoned: [row("b")],
      deleting: [row("a")],
      purgeable: [row("c")],
    });

    await expect(runStorageSweep(value, NOW)).resolves.toStrictEqual({
      abandoned: 1,
      finished: 1,
      purged: 1,
    });
    expect(calls).toStrictEqual([
      "forget t/default/a.txt",
      "markDeleted a",
      "forget t/default/b.txt",
      "purge b",
      "purge c",
    ]);
  });

  it("asks for uploads older than a day and rows past the purge window", async () => {
    const { asked, value } = port({});
    await runStorageSweep(value, NOW);

    expect(asked.abandoned?.getTime()).toBe(NOW.getTime() - ABANDONED_AFTER_MS);
    expect(asked.purgeable?.getTime()).toBe(NOW.getTime() - 30 * DAY);
  });

  it("leaves the row alone when its object delete fails", async () => {
    const { calls, value } = port({ deleting: [row("a")] });
    const failing = {
      ...value,
      forget: () => Promise.reject(new Error("the bucket is down")),
    };

    await expect(runStorageSweep(failing, NOW)).rejects.toThrow(
      "the bucket is down"
    );
    expect(calls).toStrictEqual([]);
  });
});

describe(sweep, () => {
  it("throws until a runner is registered, then calls it", async () => {
    expect(() => sweep(NOW)).toThrow(/No storage-sweep runner/);

    const result = { abandoned: 0, finished: 2, purged: 0 };
    setSweepRunner(() => Promise.resolve(result));

    await expect(sweep(NOW)).resolves.toBe(result);
  });
});
