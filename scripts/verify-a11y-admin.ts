// The accessibility gate for the signed-in admin app (issue #202). `verify-a11y.ts` checks
// the landing page, which is a folder of static files. The admin needs an api, a seeded
// database and a session, so it gets its own script on the same engine and the same tags.
//
// It signs in as the seeded superadmin through the real form, then runs axe on every route
// of the installed admin, in both themes, at a phone and a desktop width. The page list
// comes from the playground's generated route tree, so a module that adds a page adds it
// here too. A `$param` is filled from the links and the table rows of the parent page.
//
// On each page it also opens what the page offers, and scans that:
//
//   dialog   the first dialog or alert dialog trigger, on the page and in its detail panel
//   detail   the first row of a table whose rows open a detail panel
//   empty    /users with an empty answer from the api, because the seed fills that table
//
// It opens dialogs and rows and never submits one, so a run writes nothing but its session.
//
// A `serious` or `critical` finding fails the run and prints the page, the rule and the
// element. So does a page that did not load what it should: an api error, a script error, an error screen, a
// redirect to the sign-in, or a kind of state no page offered. A scan of an error screen
// would otherwise pass. A lesser finding is printed and does not fail.
//
// Prerequisite: a running, seeded playground and a browser.
//
//   pnpm play:up
//   pnpm exec playwright install chromium   # once per machine
//   pnpm verify:a11y:admin
//   pnpm play:down
//
// The `a11y-admin` job in .github/workflows/smoke.yml runs those steps every night. It is
// not in ci.yml or `deps:verify`, for the reason verify-a11y.ts gives.

/// <reference lib="dom" />

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Browser, BrowserContext, Locator, Page } from "playwright";
import { SEED_PASSWORD } from "./smoke.ts";
import { AXE_TAGS, THEMES } from "./verify-a11y.ts";

const root = resolve(import.meta.dirname, "..");
const routeTree = resolve(
  root,
  ".dev/playground/apps/admin/src/routeTree.gen.ts"
);
const ADMIN = process.env.ADMIN ?? "http://localhost:3001";
const API = process.env.API ?? "http://localhost:4000";
const SEED_ADMIN = "superadmin@example.test";
const LOGIN = "/login";

export const VIEWPORTS = [
  { width: 360, height: 800 },
  { width: 1280, height: 900 },
] as const;

/** Browser contexts at once. Each one holds a renderer, and a CI runner has four cores. */
const WORKERS = 4;

const FAILING_IMPACTS = new Set(["critical", "serious"]);

/** The kinds of state a run must meet at least once at every width and theme. */
export const REQUIRED_STATES = ["detail", "dialog", "empty"] as const;
export type State = "page" | (typeof REQUIRED_STATES)[number];

/** One element that breaks one axe rule on one page. */
export interface Violation {
  route: string;
  state: State;
  view: string;
  rule: string;
  impact: string;
  help: string;
  /** What axe measured, such as the two colours and their ratio. */
  why: string;
  /** The CSS path axe gives the element. */
  target: string;
  /** The element's opening markup. */
  html: string;
}

/** A serious finding a person has looked at and decided to live with. */
export interface Accepted {
  route: string;
  rule: string;
  /** The one theme it covers. Leave it out for a finding both themes show. */
  theme?: (typeof THEMES)[number];
  /** A part of the element's markup or of its CSS path that names it. */
  element: string;
  /** Why it stays, and what would remove it. */
  reason: string;
}

/**
 * The findings this gate lets through. An entry needs a reason a reviewer can check. One
 * that matches nothing fails the run, so a fixed finding takes its entry with it.
 */
export const ACCEPTED: readonly Accepted[] = ["/api-keys", "/payments"].map(
  (route) => ({
    element: ".border-destructive",
    reason:
      "White on the dark theme's `--destructive` is 2.88:1. A dimmer red or dark text both fix it, and either one repaints every solid destructive button, so the owner picks (#202).",
    route,
    rule: "color-contrast",
    theme: "dark" as const,
  })
);

/** The route paths in a `routeTree.gen.ts`, from its `FileRoutesByTo` interface. */
export function readRoutes(source: string): string[] {
  const body = /interface FileRoutesByTo \{([^}]*)\}/.exec(source)?.[1] ?? "";
  return [...body.matchAll(/^\s*["']([^"']+)["']:/gm)].map(
    ([, path = ""]) => path
  );
}

const segments = (path: string): string[] => path.split("/").filter(Boolean);
const isParam = (segment: string): boolean => segment.startsWith("$");

/** The route a concrete path lands on. A fixed segment beats a `$param`, as in the router. */
export function routeFor(
  routes: readonly string[],
  path: string
): string | undefined {
  const parts = segments(path);
  return routes
    .filter((route) => {
      const pattern = segments(route);
      return (
        pattern.length === parts.length &&
        pattern.every((part, i) => isParam(part) || part === parts[i])
      );
    })
    .toSorted(
      (a, b) =>
        segments(a).filter(isParam).length - segments(b).filter(isParam).length
    )[0];
}

/** The closest route above `route`, whose page links to it or lists its records. */
export function parentOf(
  routes: readonly string[],
  route: string
): string | undefined {
  const parts = segments(route);
  for (let length = parts.length - 1; length > 0; length--) {
    const parent = `/${parts.slice(0, length).join("/")}`;
    if (routes.includes(parent)) {
      return parent;
    }
  }
  return routes.includes("/") ? "/" : undefined;
}

/** Split findings into the ones that fail, the accepted ones, and unused acceptances. */
export function judge(
  violations: readonly Violation[],
  accepted: readonly Accepted[] = ACCEPTED
): { failing: Violation[]; lesser: Violation[]; unused: Accepted[] } {
  const serious = violations.filter(({ impact }) =>
    FAILING_IMPACTS.has(impact)
  );
  const covers = (entry: Accepted, found: Violation): boolean =>
    entry.route === found.route &&
    entry.rule === found.rule &&
    (entry.theme === undefined || found.view.endsWith(entry.theme)) &&
    (found.html.includes(entry.element) ||
      found.target.includes(entry.element));
  return {
    failing: serious.filter(
      (found) => !accepted.some((entry) => covers(entry, found))
    ),
    lesser: violations.filter(({ impact }) => !FAILING_IMPACTS.has(impact)),
    unused: accepted.filter(
      (entry) => !serious.some((found) => covers(entry, found))
    ),
  };
}

/** One block per rule, and one line per page and element with the views that show it. */
export function report(violations: readonly Violation[]): string[] {
  const rules = new Map<string, Map<string, Set<string>>>();
  for (const found of violations) {
    const heading = `${found.rule} (${found.impact}): ${found.help}`;
    const elements = rules.get(heading) ?? new Map<string, Set<string>>();
    const state = found.state === "page" ? "" : ` [${found.state}]`;
    const element = `${found.route}${state}: ${found.html}\n      ${found.why}`;
    elements.set(
      element,
      (elements.get(element) ?? new Set()).add(
        `${found.view} at ${found.target}`
      )
    );
    rules.set(heading, elements);
  }
  return [...rules].flatMap(([heading, elements]) => [
    heading,
    ...[...elements].map(
      ([element, views]) =>
        `  ${element}${[...views].map((view) => `\n      ${view}`).join("")}`
    ),
  ]);
}

function fail(message: string, ...detail: string[]): never {
  console.error(`verify-a11y-admin: ${message}`);
  for (const line of detail) {
    console.error(`  ${line}`);
  }
  process.exit(1);
}

const visible = (within: Page | Locator, selector: string) =>
  within.locator(selector).filter({ visible: true }).first();

const DIALOG_TRIGGER =
  '[data-slot="dialog-trigger"], [data-slot="alert-dialog-trigger"]';
const DIALOG = '[role="dialog"], [role="alertdialog"]';
// What opens a record in the shell's DataTable: the button in a row, and below `md` the
// button that is the card.
const ROW = "[data-detail-trigger] button, ul[aria-labelledby] li > button";

// The shell's ErrorState shows its code above the title. A render error lands there through
// the router's boundary, so the page throws nothing a listener could see.
const ERROR_CODE = '[data-slot="empty-header"] > p.font-mono';
// The DetailPanel's own close button, "Close <record>".
const DETAIL = 'button[aria-label^="Close "]';

/** How long the network stays quiet before a page counts as loaded, in milliseconds. */
const QUIET = 150;

/**
 * The limit for one load or one click, in milliseconds. It only has to catch a page that
 * hangs. Four cold loads of the dev server at once take 10 s on a busy machine, and a slow
 * machine is not a finding.
 */
const PATIENCE = 30_000;

/**
 * When each page last had a request in flight. Playwright's `networkidle` waits a fixed
 * 500 ms, and a run settles about 300 times.
 */
const traffic = new WeakMap<
  Page,
  { dropped: number; inFlight: number; last: number }
>();

/**
 * Chromium drops every open request when a network interface of the machine changes, such
 * as when Docker starts or stops a container. A page that lost a module stays blank, so
 * `open` loads it again.
 */
const DROPPED = "net::ERR_NETWORK_CHANGED";
const LOADS = 4;

function track(page: Page): void {
  const state = { dropped: 0, inFlight: 0, last: performance.now() };
  traffic.set(page, state);
  const count = (step: number) => (): void => {
    state.inFlight += step;
    state.last = performance.now();
  };
  page.on("request", count(1));
  page.on("requestfinished", count(-1));
  page.on("requestfailed", count(-1));
  page.on("requestfailed", (request) => {
    if (request.failure()?.errorText === DROPPED) {
      state.dropped++;
    }
  });
}

async function quiet(page: Page): Promise<void> {
  const state = traffic.get(page);
  if (state === undefined) {
    throw new Error("track(page) runs before settle(page)");
  }
  const deadline = performance.now() + PATIENCE;
  while (state.inFlight > 0 || performance.now() - state.last < QUIET) {
    if (performance.now() > deadline) {
      throw new Error(`the page still loads after ${PATIENCE / 1000} s`);
    }
    await page.waitForTimeout(25);
  }
}

/** Wait until the page has its data and nothing on it still moves. */
async function settle(page: Page): Promise<void> {
  // A click that starts a request does so after React handles it.
  await page.evaluate(
    () =>
      new Promise((done) => {
        requestAnimationFrame(() => {
          requestAnimationFrame(done);
        });
      })
  );
  await quiet(page);
  await page
    .locator('[role="status"][aria-label="Loading"]')
    .waitFor({ state: "detached" });
  await quiet(page);
  // The shell keeps its fades under reduced motion, and a half-faded panel turns contrast
  // into a coin toss. An endless animation has no end to wait for.
  await page.evaluate(async () => {
    await Promise.allSettled(
      document
        .getAnimations()
        .filter(
          (animation) =>
            animation.effect?.getComputedTiming().endTime !== Infinity
        )
        .map(async (animation) => {
          await animation.finished;
        })
    );
  });
}

/**
 * Open a path and return the one it lands on. A page that already runs the app moves
 * through the router, the way a click on a link does: a full load fetches about 290
 * modules from the dev server and takes six times as long.
 */
async function open(
  page: Page,
  path: string,
  { reload = false } = {}
): Promise<string> {
  const state = traffic.get(page);
  for (let load = 1; load <= LOADS; load++) {
    const before = state?.dropped;
    await (load === 1 && !reload && page.url().startsWith(ADMIN)
      ? page.evaluate((to) => {
          history.pushState({}, "", to);
        }, path)
      : page.goto(ADMIN + path));
    await settle(page);
    if (state?.dropped === before) {
      break;
    }
  }
  return new URL(page.url()).pathname;
}

/**
 * Work in the first organization of the signed-in admin. A new session has none active,
 * and the organization screens then show an error screen instead of their content. A
 * project with no organizations answers 404 here and needs none.
 */
async function activateOrganization(page: Page): Promise<void> {
  const failure = await page.evaluate(async (base) => {
    const list = await fetch(`${base}/list`, { credentials: "include" });
    if (list.status === 404) {
      return null;
    }
    const [first] = (await list.json()) as { id: string }[];
    if (first === undefined) {
      return "the seeded admin is in no organization";
    }
    const set = await fetch(`${base}/set-active`, {
      body: JSON.stringify({ organizationId: first.id }),
      credentials: "include",
      headers: { "content-type": "application/json" },
      method: "POST",
    });
    return set.ok ? null : `set-active answered ${set.status}`;
  }, `${API}/admin/auth/organization`);
  if (failure !== null) {
    throw new Error(failure);
  }
}

/** Fill every route's params from the links and rows a signed-in admin can follow. */
async function resolvePaths(
  page: Page,
  routes: readonly string[]
): Promise<Map<string, string>> {
  const paths = new Map(
    routes
      .filter((route) => !segments(route).some(isParam))
      .map((route) => [route, route])
  );
  const learn = (path: string): void => {
    const route = routeFor(routes, path);
    if (route !== undefined && !paths.has(route)) {
      paths.set(route, path);
    }
  };
  const visited = new Set<string>();
  const visit = async (path: string): Promise<void> => {
    if (visited.has(path)) {
      return;
    }
    visited.add(path);
    await open(page, path);
    const hrefs = await page.$$eval("a[href]", (links) =>
      links.map((link) => (link as HTMLAnchorElement).href)
    );
    for (const href of hrefs) {
      if (href.startsWith(`${ADMIN}/`)) {
        learn(new URL(href).pathname);
      }
    }
    const row = visible(page, ROW);
    if (await row.isVisible()) {
      await row.click();
      await settle(page);
      learn(new URL(page.url()).pathname);
    }
  };
  const pending = routes
    .filter((route) => segments(route).some(isParam))
    .toSorted((a, b) => segments(a).length - segments(b).length);
  if (pending.length > 0) {
    await visit("/");
  }
  for (const route of pending) {
    const parent = parentOf(routes, route);
    const path = parent === undefined ? undefined : paths.get(parent);
    if (!paths.has(route) && path !== undefined) {
      await visit(path);
    }
  }
  return paths;
}

/** Report what goes wrong behind a page, which its markup may not show. */
function listen(page: Page, problem: (detail: string) => void): void {
  page.on("pageerror", (error) => {
    problem(`the page threw ${error.message}`);
  });
  page.on("response", (response) => {
    if (response.url().startsWith(API) && response.status() >= 400) {
      problem(`${response.url()} answered ${response.status()}`);
    }
  });
  page.on("requestfailed", (request) => {
    // A navigation aborts what the last page still had in flight, and `open` repeats a
    // load that lost its network.
    const reason = request.failure()?.errorText;
    if (
      request.url().startsWith(API) &&
      reason !== "net::ERR_ABORTED" &&
      reason !== DROPPED
    ) {
      problem(`${request.url()} failed: ${reason}`);
    }
  });
}

interface Run {
  violations: Violation[];
  problems: string[];
  scans: number;
}

async function main(): Promise<void> {
  if (!existsSync(routeTree)) {
    fail("no admin app in .dev/playground.", "Run pnpm play:up first.");
  }
  const routes = readRoutes(readFileSync(routeTree, "utf-8"));
  if (!routes.includes(LOGIN)) {
    fail(`no ${LOGIN} among the routes of ${routeTree}.`);
  }
  for (const url of [`${ADMIN}/`, `${API}/health`]) {
    try {
      await fetch(url, {
        headers: { "accept-encoding": "identity" },
        signal: AbortSignal.timeout(5000),
      });
    } catch {
      fail(`nothing answers on ${url}.`, "Run pnpm play:up first.");
    }
  }

  const { chromium } = await import("playwright");
  const { AxeBuilder } = await import("@axe-core/playwright");
  const started = performance.now();
  let browser: Browser;
  try {
    browser = await chromium.launch();
  } catch (error) {
    fail(
      "Chromium did not start.",
      "Install it once with `pnpm exec playwright install chromium`.",
      String(error).split("\n")[0] ?? ""
    );
  }

  const forwarded = new Set<string>();
  const run: Run = { problems: [], scans: 0, violations: [] };

  async function scan(
    page: Page,
    where: Pick<Violation, "route" | "state" | "view">
  ): Promise<void> {
    await settle(page);
    const code = visible(page, ERROR_CODE);
    if (await code.isVisible()) {
      run.problems.push(
        `${where.route} in ${where.view}: the ${where.state} shows the ${await code.textContent()} error screen`
      );
    }
    const { violations } = await new AxeBuilder({ page })
      .withTags(AXE_TAGS)
      .analyze();
    run.scans++;
    for (const { help, id, impact, nodes } of violations) {
      for (const node of nodes) {
        run.violations.push({
          ...where,
          help,
          // Base UI numbers its ids per render, so they would split one finding into many.
          html: node.html.replaceAll(/ id="base-ui-[^"]*"/g, "").slice(0, 300),
          impact: node.impact ?? impact ?? "unknown",
          rule: id,
          target: node.target.join(" "),
          why: (node.any[0] ?? node.all[0] ?? node.none[0])?.message ?? "",
        });
      }
    }
  }

  /** Open the first dialog the page offers, scan it and close it. */
  async function scanDialog(
    page: Page,
    where: Pick<Violation, "route" | "view">
  ): Promise<boolean> {
    const dialogs = page.locator(DIALOG);
    const before = await dialogs.count();
    // Below `md` a detail panel is a sheet over the page, and only its own triggers are
    // in reach.
    const trigger = visible(before > 0 ? dialogs.last() : page, DIALOG_TRIGGER);
    if (!(await trigger.isVisible()) || !(await trigger.isEnabled())) {
      return false;
    }
    await trigger.click();
    await dialogs.nth(before).waitFor();
    await scan(page, { ...where, state: "dialog" });
    await page.keyboard.press("Escape");
    await dialogs.nth(before).waitFor({ state: "detached" });
    return true;
  }

  async function scanView(
    context: BrowserContext,
    paths: ReadonlyMap<string, string>,
    view: string
  ): Promise<void> {
    const page = await context.newPage();
    track(page);
    const met = new Set<State>();
    let at = "";
    const problem = (detail: string): void => {
      run.problems.push(`${at} in ${view}: ${detail}`);
    };
    listen(page, problem);

    for (const [route, path] of paths) {
      at = route;
      try {
        const landed = await open(page, path);
        if (landed !== path) {
          // A route that only forwards, such as /settings, is scanned where it lands.
          if (
            landed === LOGIN ||
            routeFor([...paths.keys()], landed) === undefined
          ) {
            problem(`redirected to ${landed}`);
          } else {
            forwarded.add(
              `${route} forwards to ${landed}, which is scanned there`
            );
          }
          continue;
        }
        const theme = await page.evaluate(() =>
          document.documentElement.classList.contains("dark") ? "dark" : "light"
        );
        if (!view.endsWith(theme)) {
          problem(`rendered in the ${theme} theme`);
        }
        await scan(page, { route, state: "page", view });
        if (await scanDialog(page, { route, view })) {
          met.add("dialog");
        }
        const row = visible(page, ROW);
        if (await row.isVisible()) {
          await row.click();
          await settle(page);
          // A row can also open a page of its own, which is a route of its own here.
          if (new URL(page.url()).pathname === path) {
            await visible(page, DETAIL).waitFor();
            await scan(page, { route, state: "detail", view });
            met.add("detail");
            await scanDialog(page, { route, view });
          }
        }
      } catch (error) {
        problem(String(error).split("\n")[0] ?? "");
      }
    }

    at = "/users";
    try {
      await page.route(`${API}/admin/users*`, async (request) => {
        await request.fulfill({
          headers: {
            "access-control-allow-credentials": "true",
            "access-control-allow-origin": ADMIN,
          },
          json: { total: 0, users: [] },
        });
      });
      // A full load, because the app still holds the users it fetched above.
      await open(page, "/users", { reload: true });
      await visible(page, '[data-slot="empty"]').waitFor();
      await scan(page, { route: "/users", state: "empty", view });
      met.add("empty");
    } catch (error) {
      problem(String(error).split("\n")[0] ?? "");
    }
    for (const state of REQUIRED_STATES) {
      if (!met.has(state)) {
        run.problems.push(`${view}: no page showed a ${state} state to scan`);
      }
    }
  }

  const unresolved: string[] = [];
  try {
    const setup = await browser.newContext({ reducedMotion: "reduce" });
    setup.setDefaultTimeout(PATIENCE);
    const page = await setup.newPage();
    track(page);
    await open(page, LOGIN);
    await page.getByLabel("Email").fill(SEED_ADMIN);
    await page.getByLabel("Password", { exact: true }).fill(SEED_PASSWORD);
    await page.getByRole("button", { exact: true, name: "Sign in" }).click();
    await page.waitForURL(`${ADMIN}/`);
    await activateOrganization(page);
    const signedIn = routes.filter((route) => route !== LOGIN);
    const paths = await resolvePaths(page, signedIn);
    unresolved.push(...signedIn.filter((route) => !paths.has(route)));
    const cookies = await setup.cookies();
    await setup.close();

    const views = THEMES.flatMap((theme) =>
      VIEWPORTS.map((viewport) => ({ theme, viewport }))
    );
    const queue = [...views];
    const work = async (): Promise<void> => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        const { theme, viewport } = next;
        const view = `${viewport.width}px ${theme}`;
        const options = {
          colorScheme: theme,
          reducedMotion: "reduce" as const,
          viewport,
        };
        const setTheme = (value: string): void => {
          localStorage.setItem("theme", value);
        };
        // One context for the sign-in and the pages behind it, so the second load finds the
        // dev server's modules in the browser cache.
        const context = await browser.newContext(options);
        context.setDefaultTimeout(PATIENCE);
        await context.addInitScript(setTheme, theme);
        const login = await context.newPage();
        track(login);
        const problem = (detail: string): void => {
          run.problems.push(`${LOGIN} in ${view}: ${detail}`);
        };
        listen(login, problem);
        try {
          await open(login, LOGIN);
          await login.getByLabel("Email").waitFor();
          await scan(login, { route: LOGIN, state: "page", view });
        } catch (error) {
          problem(String(error).split("\n")[0] ?? "");
        }
        await login.close();

        await context.addCookies(cookies);
        await scanView(context, paths, view);
        await context.close();
      }
    };
    await Promise.all(Array.from({ length: WORKERS }, work));
  } finally {
    await browser.close();
  }

  const { failing, lesser, unused } = judge(run.violations);
  const problems = [
    ...unresolved.map((route) => `${route}: no link or row leads to it`),
    ...new Set(run.problems),
    ...unused.map(
      ({ element, route, rule }) =>
        `ACCEPTED entry ${rule} on ${route} (${element}) matches nothing; delete it`
    ),
  ];
  if (lesser.length > 0) {
    console.log("\nMinor and moderate findings, which do not fail the run:");
    console.log(report(lesser).join("\n"));
  }
  const seconds = ((performance.now() - started) / 1000).toFixed(0);
  const summary = `${routes.length} routes, ${run.scans} scans in ${seconds}s`;
  for (const line of forwarded) {
    console.log(line);
  }
  for (const { element, reason, route, rule } of ACCEPTED) {
    console.log(`accepted: ${rule} on ${route} (${element}): ${reason}`);
  }
  if (failing.length === 0 && problems.length === 0) {
    console.log(`verify-a11y-admin: ok, ${summary}, no serious finding.`);
    return;
  }
  if (failing.length > 0) {
    console.error(`\n${report(failing).join("\n")}`);
  }
  if (problems.length > 0) {
    console.error(`\nPages that did not load as expected:`);
    console.error(problems.map((line) => `  ${line}`).join("\n"));
  }
  fail(
    `${failing.length} serious finding(s) and ${problems.length} problem(s): ${summary}.`
  );
}

// Only when run directly, so the test can import the pure functions above.
if (
  process.argv[1] !== undefined &&
  import.meta.filename === resolve(process.argv[1])
) {
  await main();
}
