import { describe, expect, it } from "vitest";
import { assetLinks, normalizeFingerprint } from "./asset-links";

const COLONS =
  "14:6D:E9:83:C5:73:06:50:D8:EE:B9:95:2F:34:FC:64:16:A0:83:42:E6:1D:BE:A8:8A:04:96:B2:3F:CF:44:E5";
const BARE = COLONS.replaceAll(":", "").toLowerCase();

describe(normalizeFingerprint, () => {
  it("keeps the colon form", () => {
    expect(normalizeFingerprint(COLONS)).toBe(COLONS);
  });

  it("upper-cases and adds colons to a bare hex string", () => {
    expect(normalizeFingerprint(` ${BARE} `)).toBe(COLONS);
  });

  it("throws on a SHA-1 or a typo", () => {
    expect(() => normalizeFingerprint("14:6D:E9:83:C5")).toThrow(
      /not a SHA-256 certificate fingerprint/u
    );
    expect(() => normalizeFingerprint(`${COLONS}:00`)).toThrow(
      /not a SHA-256 certificate fingerprint/u
    );
  });
});

describe(assetLinks, () => {
  it("is empty with no fingerprint", () => {
    expect(assetLinks("com.acme.app", [])).toStrictEqual([]);
  });

  it("lists the package and each fingerprint once", () => {
    expect(assetLinks("com.acme.app", [COLONS, BARE])).toStrictEqual([
      {
        relation: ["delegate_permission/common.handle_all_urls"],
        target: {
          namespace: "android_app",
          package_name: "com.acme.app",
          sha256_cert_fingerprints: [COLONS],
        },
      },
    ]);
  });
});
