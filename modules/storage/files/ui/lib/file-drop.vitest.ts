// Tests for the FileDrop checks.

import { describe, expect, it } from "vitest";
import { fileDropError, fileSize, uploadedSize } from "./file-drop";

const MB = 1024 * 1024;
const png = (size: number) => ({ size, type: "image/png" });
const accept = ["image/png", "application/pdf"];

describe(fileDropError, () => {
  it("accepts a file of an allowed type within the cap", () => {
    expect(fileDropError(png(MB), accept, 5 * MB)).toBeNull();
  });

  it("refuses a type outside the list", () => {
    expect(fileDropError({ size: MB, type: "text/html" }, accept, 5 * MB)).toBe(
      "badType"
    );
  });

  it("takes any type when the accept list is empty", () => {
    expect(
      fileDropError({ size: MB, type: "text/csv" }, [], 5 * MB)
    ).toBeNull();
  });

  it("refuses an empty file", () => {
    expect(fileDropError(png(0), accept, 5 * MB)).toBe("empty");
  });

  it("refuses a file over the cap, and takes one at the cap", () => {
    expect(fileDropError(png(5 * MB + 1), accept, 5 * MB)).toBe("tooLarge");
    expect(fileDropError(png(5 * MB), accept, 5 * MB)).toBeNull();
  });

  it("refuses any file once the list is full", () => {
    expect(fileDropError(png(MB), accept, 5 * MB, 2, 3)).toBeNull();
    expect(fileDropError(png(MB), accept, 5 * MB, 3, 3)).toBe("tooMany");
  });
});

describe(fileSize, () => {
  it("rounds to whole kilobytes under a megabyte, never below 1", () => {
    expect(fileSize(10)).toStrictEqual({ unit: "kb", size: "1" });
    expect(fileSize(300 * 1024)).toStrictEqual({ unit: "kb", size: "300" });
  });

  it("gives megabytes with one decimal from 1 MB up", () => {
    expect(fileSize(2.4 * MB)).toStrictEqual({ unit: "mb", size: "2.4" });
  });
});

describe(uploadedSize, () => {
  it("splits a megabyte total by the progress, clamped to 0..100", () => {
    expect(uploadedSize(2 * MB, 50)).toStrictEqual({
      unit: "mb",
      done: "1.0",
      total: "2.0",
    });
    expect(uploadedSize(2 * MB, 150)).toStrictEqual({
      unit: "mb",
      done: "2.0",
      total: "2.0",
    });
    expect(uploadedSize(2 * MB, -5)).toStrictEqual({
      unit: "mb",
      done: "0.0",
      total: "2.0",
    });
  });

  it("counts a file under 1 MB in kilobytes, so it never reads 0.0 of 0.0", () => {
    expect(uploadedSize(12 * 1024, 50)).toStrictEqual({
      unit: "kb",
      done: "6",
      total: "12",
    });
  });
});
