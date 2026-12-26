---
title: The development Postgres accepts connections from this machine only
---

The root `compose.yaml` published the development database as `5432:5432`. Docker opens such a port on every network interface, so any machine that reached yours could connect with the password `postgres`. The port is now `127.0.0.1:5432:5432`.

## What update does

It writes the new `ports` line into `compose.yaml`. The port number, the credentials and the `postgres-data` volume stay the same, so no data moves. A running container keeps the old binding until Docker creates it again.

## What update merges

`compose.yaml`, if you edited it. If you changed the `ports` line, such as for another port number, the file gets conflict markers there. Keep your port number and put `127.0.0.1:` in front of it, for example `"127.0.0.1:${POSTGRES_PORT:-5442}:5432"`. Docker reads the file again only after you delete the marker lines.

## What you do

1. Run `docker compose up -d` in the project root. It creates the container again with the new binding, on the same volume.
2. If you open this database from another machine, use an SSH tunnel: `ssh -L 5432:127.0.0.1:5432 <host>`. To keep the open port instead, write `"5432:5432"` back; a later update keeps your line.

## Verify

```sh
docker compose port postgres 5432
pnpm db:status
```

The first command prints `127.0.0.1:` and your port. `pnpm db:status` lists the same migrations as before.
