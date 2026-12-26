import type { APIRoute } from "astro";
import { robotsTxt } from "../lib/robots";

// An endpoint rather than a file in public/, so the `Sitemap:` line takes its origin from
// `PUBLIC_SITE_URL`, the key the canonical URLs use. Built at build time. The crawler rules
// live in src/lib/robots.ts.
export const GET: APIRoute = ({ site }) => {
  if (site === undefined) {
    throw new Error("Set PUBLIC_SITE_URL; robots.txt needs it.");
  }
  return new Response(robotsTxt(site), {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
};
