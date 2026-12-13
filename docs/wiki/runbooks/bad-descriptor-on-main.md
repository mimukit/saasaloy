# A bad descriptor reached `main`

The repo is the registry, so there is no build, no publish and no cache between a merge and a downstream install that reads `main`. A released CLI reads the default registry at the tag of its own version ([ADR 0062](../../adr/0062-adr-the-default-registry-reads-the-release-tag-of-the-cli-2026-11-17.md)), so a broken `modules/<name>/registry-item.json` on `main` reaches only an install that asks for `@main`, a development build pointed at `main`, and the next release cut from that commit. Treat it as an outage for those readers, and fix it before the next release.

## Symptoms

A downstream `saasaloy add` cancels with one of the descriptor validation errors:

```text
Unknown module "<name>" — no <name>/registry-item.json in the registry.
Module "<name>" has an invalid descriptor:
  <ajv errors, one per line>
  /name: declares name "<other>" — the folder and the descriptor name must match
  /patches/<n>/kind: "plugin-array" is a retired patch kind — write it as an `entries` row into a "calls" table, the shape that replaced it (plan 0116)
Run `saasaloy doctor` on the module folder to list every retired patch kind it still names (ADR 0046).
```

The last line appears only when the descriptor still names a retired table patch kind: `plugin-array`, `const-array`, `chained-route` or `nav-entry`. Each one is now an `entries` row into a table of shape `calls`, `objects`, `routes` or `nav`. At the running CLI's own release, `add` and `doctor` both refuse such a descriptor. Only the read of an older release, such as the base of an `update` merge, drops those patches and loads the rest (`packages/cli/src/lib/retired-keys.ts`).

An unknown module is refused on its own line, so it names the missing folder only. A module the graph pulled in as a prerequisite reports the same errors with `(required by <module>)` appended.

## 1. Work out who is actually broken

Not everyone is, and the difference decides how loud you have to be.

**Protected.** A plain `saasaloy add <name>`, `saasaloy update` or `saasaloy list` with a released CLI. It reads the tag of its own version, and a tag never moves, so a break on `main` does not reach it. A break inside a released tag is not fixed by a revert: it needs a new patch release.

**Not protected.** Everything that reads `main`:

- `saasaloy list @main`. `add` refuses a `@ref` on the default registry, because the default registry moves as one release.
- a development build that reads a checkout of `main` through `SAASALOY_REGISTRY_DIR`.

One more thing to know before you rely on `list` to detect this: `list` builds its names
from the repo's git tree and reads no descriptors, so **a broken module still appears in
the list**. It fails only at `add`. A green `list` proves nothing here.

## 2. Confirm the break locally

Reproduce from a clean checkout of `main`, without touching GitHub, by pointing the CLI at
the checkout:

```bash
git clone https://github.com/mimukit/saasaloy.git /tmp/saasaloy-check
cd /path/to/a/scaffolded/project
SAASALOY_REGISTRY_DIR=/tmp/saasaloy-check/modules saasaloy add <name> --dry-run
```

The local source uses the same loader and the same schema validation as a remote fetch, so
the error you get here is the error downstream users are getting. `--dry-run` stops before
anything is written.

`saasaloy doctor` answers the same question on a checkout and needs no scaffolded project. It reads each descriptor through the same `readDescriptor` as `add` (`packages/cli/src/lib/descriptor.ts`), so the two give one verdict on the schema, the folder name and a retired patch kind. Doctor then adds rules of its own, and it reports every finding rather than the first: `saasaloy doctor /tmp/saasaloy-check/modules` checks the whole registry, `saasaloy doctor /tmp/saasaloy-check/modules/<name>` checks one module. A run with findings exits 2, the refusal code.

## 3. Revert on `main`

There is no artifact to invalidate and no release to yank. The revert commit becomes the
new default-branch tip, and the next unpinned resolve picks it up.

```bash
git checkout main
git pull
git revert <bad-sha>
git push origin main
```

If the bad descriptor arrived in a merge commit, revert the merge (`git revert -m 1
<merge-sha>`). Prefer reverting over a forward fix while people are broken: a revert is one
reviewable commit that restores a state you know worked, and you can land the real fix
afterwards without a clock running.

Force-pushing over the bad commit would also work mechanically, but it orphans the SHA that
every lockfile written since the merge points at, which turns one broken module into
unreproducible installs. Do not do it.

## 4. Verify the fix

Re-run step 2 against a fresh clone, then confirm the remote path end to end from a
scratch project:

```bash
saasaloy init /tmp/verify-app --no-install
cd /tmp/verify-app
saasaloy add <name> --dry-run
```

`--dry-run` is enough: the descriptor is fetched, validated and planned before the write
stage, so it exercises everything that was failing.

## 5. Tell the affected users

Anyone who hit this needs one of two things:

- **Nothing**, if the revert is already on `main`. Their next `saasaloy list @main`, or a pull of the checkout `SAASALOY_REGISTRY_DIR` points at, reads the new tip.
- **A pinned checkout**, if they need to move before the revert lands. Check out `<last-good-sha>` in the checkout `SAASALOY_REGISTRY_DIR` points at. `saasaloy add` refuses `mimukit/saasaloy@<last-good-sha>/<name>`, because the default registry moves as one release ([reference](../reference.md#module-coordinates)).

## Why there is no faster lever

Merging publishes to every `@main` reader
([ADR 0012](../../adr/0012-adr-remote-first-registry-repo-is-the-registry-2026-07-23.md), [ADR 0062](../../adr/0062-adr-the-default-registry-reads-the-release-tag-of-the-cli-2026-11-17.md)),
and CI does not validate descriptors. `.github/workflows/ci.yml` runs `pnpm lint`,
`pnpm typecheck`, `pnpm test`, `pnpm verify:content`, `pnpm verify:pins`, `pnpm docs:check` and `pnpm badges:check` on every push and pull request, and
no step calls `saasaloy doctor` over `modules/`. Review is still the only thing between a
descriptor and every downstream install.
[#46](https://github.com/mimukit/saasaloy/issues/46) adds the gate that would have caught
this.

Until then, the cheap prevention is `saasaloy doctor modules` or step 2, run *before* the merge. See
[Contribute a module](../how-to/contribute-a-module.md#test-it-before-you-open-the-pr).

_Verified against `main`@`03184dff` on 2026-12-13._
