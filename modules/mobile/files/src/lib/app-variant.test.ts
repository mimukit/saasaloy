// Tests for ./app-variant.ts. Not shipped: see ./session-storage.test.ts.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { appVariant, variantIdentity } from "./app-variant.ts";

const IDENTITY = {
  name: "Acme",
  scheme: "acme",
  androidPackage: "com.acme.app",
  iosBundleIdentifier: "com.acme.app",
};

describe("appVariant", () => {
  it("is production when unset", () => {
    assert.equal(appVariant(), "production");
    assert.equal(appVariant(""), "production");
  });

  it("reads each variant", () => {
    assert.equal(appVariant("development"), "development");
    assert.equal(appVariant("preview"), "preview");
    assert.equal(appVariant("production"), "production");
  });

  it("throws on any other value", () => {
    assert.throws(() => appVariant("staging"), /APP_VARIANT is "staging"/u);
  });
});

describe("variantIdentity", () => {
  it("keeps the production identity as it is", () => {
    assert.deepEqual(variantIdentity(IDENTITY, "production"), IDENTITY);
  });

  it("suffixes the ids and the name of a development build", () => {
    assert.deepEqual(variantIdentity(IDENTITY, "development"), {
      name: "Acme (Dev)",
      scheme: "acme",
      androidPackage: "com.acme.app.dev",
      iosBundleIdentifier: "com.acme.app.dev",
    });
  });

  it("suffixes the ids and the name of a preview build", () => {
    const preview = variantIdentity(IDENTITY, "preview");
    assert.equal(preview.androidPackage, "com.acme.app.preview");
    assert.equal(preview.name, "Acme (Preview)");
  });

  it("keeps one scheme for every variant", () => {
    assert.equal(variantIdentity(IDENTITY, "development").scheme, "acme");
  });
});
