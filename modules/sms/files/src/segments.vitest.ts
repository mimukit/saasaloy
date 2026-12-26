// Tests for the segment estimate in ./segments.ts: the single-part limits of both
// encodings, the step to a concatenated message, and the GSM-7 extension characters that
// cost two septets.

import { describe, expect, it } from "vitest";
import { countSegments, measureSegments } from "./segments";

describe("measureSegments: GSM-7", () => {
  it("fits 160 characters in one segment", () => {
    expect(measureSegments("a".repeat(160))).toStrictEqual({
      encoding: "gsm-7",
      units: 160,
      segments: 1,
    });
  });

  it("splits 161 characters into two parts of 153", () => {
    expect(measureSegments("a".repeat(161))).toStrictEqual({
      encoding: "gsm-7",
      units: 161,
      segments: 2,
    });
  });

  it("counts an extension character as two septets", () => {
    expect(measureSegments("€")).toStrictEqual({
      encoding: "gsm-7",
      units: 2,
      segments: 1,
    });
  });

  it("pushes 159 characters plus one extension character to two segments", () => {
    const body = `${"a".repeat(159)}€`;

    expect(measureSegments(body).units).toBe(161);
    expect(countSegments(body)).toBe(2);
  });
});

describe("measureSegments: UCS-2", () => {
  it("fits 70 characters in one segment", () => {
    expect(measureSegments("অ".repeat(70))).toStrictEqual({
      encoding: "ucs-2",
      units: 70,
      segments: 1,
    });
  });

  it("splits 71 characters into two parts of 67", () => {
    expect(measureSegments("অ".repeat(71))).toStrictEqual({
      encoding: "ucs-2",
      units: 71,
      segments: 2,
    });
  });

  it("switches the whole body to UCS-2 for one non-GSM character", () => {
    expect(measureSegments(`${"a".repeat(69)}✅`).encoding).toBe("ucs-2");
  });
});
