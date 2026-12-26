# QA Plan: clear defects from the zero-to-MVP agent run

_Generated 2026-12-26 · against `e51827ca` (clean) · covers items 1, 3, 4, 9, 10, 14, 18, 19 and 20 of issue #389_

## Summary
- An agent can scaffold into an existing repository, add modules with a hand-added env key, and follow a written procedure when `add` exits 3.
- Working means: no conflict markers in `AGENTS.md`, `.gitignore` or `.env.example`, a true wire-up notice, no hydration warning, and a development database that only this machine can reach.

## Environment
The agent used throwaway projects in `.dev/` with the built CLI and the local `modules/`. Postgres ran in a separate container on its own port.

## Automated verification (by AI agent)
_The agent ran these checks. The tester does nothing._

**Item 1, `init` in an existing repository.**

- ✅ Before the fix, `init . --force --yes` left markers in `AGENTS.md` and `.gitignore` and wrote no `.env`.
- ✅ After the fix, neither file has a marker, the owner's text comes first, `apps/web/.env` exists, and the history holds only the owner's commit.
- ✅ The next steps name the scaffold commit. After it, `add` with nine modules exits 0.
- ✅ A file that still gets markers, such as `turbo.json`, is named in a `conflict` line.

**Item 3, exit 3.**

- ✅ A project renamed after `init` still exits 3 on the next `add`. After the files were resolved with the new procedure, the following `add` had no conflict.

**Item 4, a hand-added env key.**

- ✅ Before the fix, a `PUBLIC_APP_URL` line under `# @services web` made `add` exit 3.
- ✅ After the fix, two `add` runs and one `remove` exit 0. The key stays in the `web` section, and a typed `PUBLIC_SITE_URL` stays.
- ✅ When another edit still conflicts, the key stays on the project's side of the markers.

**Items 9, 10 and 14, text.**

- ✅ `scripts/skills.test.ts` checks the commit question and the exit-3 procedure. `scripts/llms-txt.test.ts` checks the `schemaVersion` against the CLI source.
- ✅ `add logger --dry-run --json` prints one document that `JSON.parse` accepts.

**Item 18, the wire-up notice.**

- ✅ With `auth`, `shell`, `app`, `agent` and `notification`, no "Manual wire-up needed" line prints for them. `waitlist` and `ai` still print it.
- ✅ `auth-phone` and `agent`, which ship their own routes, point at their Wire-up section.

**Item 19, the theme toggle, in headless Chromium on `astro dev`.**

- ✅ Before the fix, the page logs one hydration error in light and one in dark. After the fix, it logs none.
- ✅ The button name follows the theme, and a press changes it.

**Item 20, the Postgres port.**

- ✅ A container made with the old line and a row in a table, then `docker compose up -d` with the new line: the port moves from `0.0.0.0` to `127.0.0.1`, and the row is still there.
- ✅ The update writes `compose.yaml` clean in growaloy and primeshopr, tested on copies. workaloy changed the same line, so it gets one conflict.

**Repository checks.**

- ✅ Every step of `pnpm gate` passes, run as separate commands. One CLI test hit its 5 s limit while the machine was overloaded. It takes 3 s with and without this change, and the whole CLI suite passed on the next run (1,511 tests).
- ✅ `pnpm scaffold:check` passes on a separate Postgres container.

## Not covered / needs human judgment
- No agent ran the whole workflow from `llms.txt` to an MVP again. The skill text is checked by its tests and by hand only.
- Decide if growaloy and primeshopr need the database port from another machine. If so, use an SSH tunnel or keep the old line, as the update note says.
