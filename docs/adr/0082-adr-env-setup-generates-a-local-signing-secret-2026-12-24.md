# 0082: A dev env:setup generates a blank signing secret, and production never gets one

`storage` requires `STORAGE_URL_SECRET`, the HMAC key of its upload and download links, and nothing generated one. An unattended build may not write a secret, so one real MVP build ran for ten hours with an api that could not start. Its agents wrote three browser harnesses in place of `pnpm dev`, and a broken photo upload stayed in a commit for four hours.

**A descriptor names such a key in `envGenerated`, and a dev `pnpm env:setup` fills a blank one with 32 random bytes.** The CLI writes a `# @generate-local` line above the key in `packages/env/.env.example`, and `packages/env` reads that line. The value goes into the `.env` of each service that reads the key, one value for all of them, and later runs keep it. A value in the value source wins.

## Status

accepted. It extends the env capability of ADRs 0039 and 0040. `envGenerated` is a new descriptor field, so under ADR 0044 the CLI moves to 0.17.0, and `storage` declares `requires.saasaloy: ">=0.17.0"`.

## Considered Options

- **A fixed development default in `devVars`.** Rejected. The default is public, and a deploy that copies it signs links with a key anyone can read.
- **Write the value into `packages/env/.env`.** Rejected. That file is the person's, `env:setup` never writes it, and in a linked worktree it is the main checkout's.
- **Name the key in `packages/env`.** Rejected. The base would then know a module's key.
- **Generate under `--example` too, so CI has a value.** Rejected. The build task hashes each `.env`, so a new value on every run misses the Turborepo cache.

## Consequences

- Production is unchanged: the deploy check and `createEnv` name the blank key.
- Each checkout signs with its own key, so a link signed in one worktree fails in another. Local objects do not cross checkouts either.
- `saasaloy env --check` still reports the key as unset, because it reads `packages/env/.env` alone.
- Only a secret this project both writes and reads qualifies. A vendor's key never does.
