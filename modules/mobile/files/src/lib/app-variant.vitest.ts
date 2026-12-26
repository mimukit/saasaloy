import { describe, expect, it } from "vitest";
import { appVariant, variantIdentity } from "./app-variant";

const IDENTITY = {
  name: "Acme",
  scheme: "acme",
  androidPackage: "com.acme.app",
  iosBundleIdentifier: "com.acme.app",
};

describe(appVariant, () => {
  it("is production when unset", () => {
    expect(appVariant()).toBe("production");
    expect(appVariant("")).toBe("production");
  });

  it("reads each variant", () => {
    expect(appVariant("development")).toBe("development");
    expect(appVariant("preview")).toBe("preview");
    expect(appVariant("production")).toBe("production");
  });

  it("throws on any other value", () => {
    expect(() => appVariant("staging")).toThrow(/APP_VARIANT is "staging"/u);
  });
});

describe(variantIdentity, () => {
  it("keeps the production identity as it is", () => {
    expect(variantIdentity(IDENTITY, "production")).toStrictEqual(IDENTITY);
  });

  it("suffixes the ids and the name of a development build", () => {
    expect(variantIdentity(IDENTITY, "development")).toStrictEqual({
      name: "Acme (Dev)",
      scheme: "acme",
      androidPackage: "com.acme.app.dev",
      iosBundleIdentifier: "com.acme.app.dev",
    });
  });

  it("suffixes the ids and the name of a preview build", () => {
    const preview = variantIdentity(IDENTITY, "preview");

    expect(preview.androidPackage).toBe("com.acme.app.preview");
    expect(preview.name).toBe("Acme (Preview)");
  });

  it("keeps one scheme for every variant", () => {
    expect(variantIdentity(IDENTITY, "development").scheme).toBe("acme");
  });
});
