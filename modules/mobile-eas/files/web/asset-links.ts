// The Digital Asset Links statement Android reads from `/.well-known/assetlinks.json`
// before it opens this site's links in the app.

const FINGERPRINT = /^(?:[0-9A-F]{2}:){31}[0-9A-F]{2}$/u;

/**
 * A SHA-256 certificate fingerprint in the form Android compares: 32 upper-case hex bytes
 * joined by colons. Accepts lower case and a bare 64-digit hex string; throws on anything
 * else, so a typo fails the build instead of serving a file Android ignores.
 */
export function normalizeFingerprint(raw: string): string {
  const trimmed = raw.trim().toUpperCase();
  const joined = /^[0-9A-F]{64}$/u.test(trimmed)
    ? (trimmed.match(/../gu) ?? []).join(":")
    : trimmed;
  if (!FINGERPRINT.test(joined)) {
    throw new Error(
      `"${raw}" is not a SHA-256 certificate fingerprint. Use 32 hex bytes joined by colons, such as the value \`eas credentials\` prints.`
    );
  }
  return joined;
}

export interface AssetLinkStatement {
  relation: string[];
  target: {
    namespace: "android_app";
    package_name: string;
    sha256_cert_fingerprints: string[];
  };
}

/** One statement for the package, or none while no fingerprint is set. */
export function assetLinks(
  packageName: string,
  fingerprints: readonly string[]
): AssetLinkStatement[] {
  if (fingerprints.length === 0) {
    return [];
  }
  return [
    {
      relation: ["delegate_permission/common.handle_all_urls"],
      target: {
        namespace: "android_app",
        package_name: packageName,
        sha256_cert_fingerprints: [
          ...new Set(fingerprints.map((value) => normalizeFingerprint(value))),
        ],
      },
    },
  ];
}
