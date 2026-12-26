// The body of src/pages/robots.txt.ts, kept apart from the route so a test can call it: a
// `.ts` file in src/pages/ is itself a route, a test file included.
//
// Every crawler may read every page: search engines, AI search and answer engines,
// user-triggered assistants, and training crawlers alike. To opt out of AI training only,
// add a group such as "User-agent: GPTBot" / "Disallow: /" for GPTBot, ClaudeBot and
// CCBot. That does not remove the site from AI search answers.

/** The robots.txt text, with the sitemap's address on `site`. */
export function robotsTxt(site: URL): string {
  return [
    "User-agent: *",
    "Allow: /",
    "",
    `Sitemap: ${new URL("/sitemap.xml", site).href}`,
    "",
  ].join("\n");
}
