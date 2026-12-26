// Tests for ./mapping.ts.

import { describe, expect, it } from "vitest";
import {
  cloneIdOf,
  formatMapping,
  mappingStatement,
  parseMapping,
} from "./mapping";

const MAPPING = {
  prefix: "acme_dev",
  branch: "feat-a",
  worktree: "/home/dev/worktrees/acme/feat-a",
  clone: "0123456789ab",
};

describe(cloneIdOf, () => {
  it("gives every worktree of one clone the same id", () => {
    expect(cloneIdOf("box", "/home/dev/acme/.git")).toBe(
      cloneIdOf("box", "/home/dev/acme/.git")
    );
    expect(cloneIdOf("box", "/home/dev/acme/.git")).toMatch(/^[0-9a-f]{12}$/);
  });

  it("tells a second clone and another host apart", () => {
    const id = cloneIdOf("box", "/home/dev/acme/.git");

    expect(id).not.toBe(cloneIdOf("box", "/home/dev/acme-2/.git"));
    expect(id).not.toBe(cloneIdOf("laptop", "/home/dev/acme/.git"));
  });
});

describe("formatMapping / parseMapping", () => {
  it("round-trips a mapping with the saasaloy marker", () => {
    const text = formatMapping(MAPPING);

    expect(JSON.parse(text).saasaloy).toBe(1);
    expect(parseMapping(text)).toStrictEqual(MAPPING);
  });

  it("reads nothing out of a comment that is not a mapping", () => {
    expect(parseMapping(null)).toBeUndefined();
    expect(parseMapping("")).toBeUndefined();
    expect(parseMapping("staging copy, do not drop")).toBeUndefined();
    expect(
      parseMapping('{"branch":"x","worktree":"/w","clone":"c"}')
    ).toBeUndefined();
    expect(
      parseMapping('{"saasaloy":2,"branch":"x","worktree":"/w","clone":"c"}')
    ).toBeUndefined();
    expect(parseMapping('{"saasaloy":1,"branch":"x"}')).toBeUndefined();
    // A mapping with no project prefix cannot say which project it belongs to.
    expect(
      parseMapping('{"saasaloy":1,"branch":"x","worktree":"/w","clone":"c"}')
    ).toBeUndefined();
    expect(parseMapping("[1]")).toBeUndefined();
  });
});

describe(mappingStatement, () => {
  it("quotes the comment and doubles a single quote in it", () => {
    const statement = mappingStatement("app_dev", "app_dev_feat_a", {
      ...MAPPING,
      worktree: "/home/o'neil/acme",
    });

    expect(statement).toMatch(/^COMMENT ON DATABASE "app_dev_feat_a" IS '.*'$/);
    expect(statement).toContain("/home/o''neil/acme");
  });

  it("refuses a database these scripts do not manage", () => {
    expect(() =>
      mappingStatement("app_dev", 'other"; drop database x; --', MAPPING)
    ).toThrow("Refusing to create or drop");
  });
});
