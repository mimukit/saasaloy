import type { APIRoute } from "astro";
import { config } from "@repo/config";
import { assetLinks } from "../../lib/asset-links";

// `/.well-known/assetlinks.json`, built at build time from the `mobile` and `mobile-eas`
// config sections. Android fetches it to verify that the app may open this site's links.
// It names the production package only: the dev and preview builds carry other ids.
export const GET: APIRoute = () =>
  new Response(
    `${JSON.stringify(
      assetLinks(
        config.mobile.androidPackage,
        config["mobile-eas"].androidCertFingerprints
      ),
      null,
      2
    )}\n`,
    { headers: { "Content-Type": "application/json" } }
  );
