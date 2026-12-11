// The three builds of one app: `development` (the dev client), `preview` (internal
// testing) and `production` (the store build). Each gets its own application id and name,
// so all three install side by side on one phone. EAS sets `APP_VARIANT` per build
// profile; a production build leaves it unset.
//
// The scheme stays the same in every variant, because the api trusts one `<scheme>://`.

export const APP_VARIANTS = ["development", "preview", "production"] as const;

export type AppVariant = (typeof APP_VARIANTS)[number];

/** The section values `app.config.ts` reads from `config.mobile`. */
export interface MobileIdentity {
  name: string;
  scheme: string;
  androidPackage: string;
  iosBundleIdentifier: string;
}

/** `APP_VARIANT` as a variant. Unset is `production`; any other value throws. */
export function appVariant(raw?: string): AppVariant {
  if (raw === undefined || raw === "") {
    return "production";
  }
  const found = APP_VARIANTS.find((variant) => variant === raw);
  if (!found) {
    throw new Error(
      `APP_VARIANT is "${raw}". Use one of ${APP_VARIANTS.join(", ")}, or leave it unset for production.`
    );
  }
  return found;
}

const SUFFIX: Record<AppVariant, { id: string; name: string }> = {
  development: { id: ".dev", name: " (Dev)" },
  preview: { id: ".preview", name: " (Preview)" },
  production: { id: "", name: "" },
};

/** The identity one variant installs under. */
export function variantIdentity(
  identity: MobileIdentity,
  variant: AppVariant
): MobileIdentity {
  const suffix = SUFFIX[variant];
  return {
    name: `${identity.name}${suffix.name}`,
    scheme: identity.scheme,
    androidPackage: `${identity.androidPackage}${suffix.id}`,
    iosBundleIdentifier: `${identity.iosBundleIdentifier}${suffix.id}`,
  };
}
