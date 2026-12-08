# Contributing to Command Center

Thanks for helping. This file is the whole process: two branches, one command before you push, and a few
rules about what belongs in the repository.

## Branches

| Branch | What it is |
|---|---|
| `main` | the last release, tagged `vX.Y.Z`. Nothing is committed here directly |
| `dev` | what goes into the next release; `main` is always an ancestor of it |
| `your-branch` | one change, branched off `dev`, merged back through a pull request |

A release moves `main` to the state of `dev` and tags it. Previews are tagged `vX.Y.Z-beta.N` on `dev`.

## Before you push: `scripts/preflight.sh`

CI runs seven kinds of check. The same checks run locally, in about two minutes:

```bash
scripts/preflight.sh              # checks the COMMITTED tree — what a push actually sends
scripts/preflight.sh --worktree   # checks your files as they are now
scripts/preflight.sh --fast       # skips the two checks that need Docker
```

It checks: nothing site-specific or secret is committed, shell and Python syntax, device templates and the
example configs, every UI string present in all three languages, TypeScript types, lint, unit tests, dead
code, and that the migrations apply to an empty database and match `schema.prisma`.

It needs `python3`, Docker, and `app/node_modules` (`cd app && npm ci` once). Green here means CI will be
green, except for the two things only CI can do: building the Docker images and a fresh install from scratch.

To have it run by itself before every push:

```bash
scripts/install-hooks.sh          # git uses .githooks/ from then on
```

The hook refuses the push when a check fails; `git push --no-verify` is the deliberate way past it.

## Rules that the checks enforce

- **Nothing about one particular site in the code.** No addresses, host names, serials or IDs — they live in
  `site.json`, `.env` and `inventory.json`, none of which is ever committed.
- **Every UI string is a key** in `app/messages/{en,ru,pl}.json`, in all three languages. No text in code.
- **A new API route checks the role itself** (`requireRole`), or carries its own credential and is listed in
  `app/test/routeGuards.test.ts` as such.
- **A schema change comes with a migration.** `npm run db:migrate -- --name what_changed`.
- **No secrets, keys or `.env` files**, ever, in any commit.

## Commits

```
<type>: <what changed>
```

`feat`, `fix`, `refactor`, `docs`, `test`, `chore`, `perf`, `ci`. Write what changed and why in the body when
the subject is not enough. One change per commit where you can manage it.

## Where things are

Start with [README.md](README.md) for what CMD is, [INSTALL.md](INSTALL.md) for a working installation to
develop against, and [CONVENTIONS.md](CONVENTIONS.md) for naming and configuration rules. Modules live in
`app/src/modules/<id>/`, device templates in `app/src/devices/templates/`, the agent in `agent/`.

## Pull requests

- Branch off `dev`, keep the branch to one subject.
- `scripts/preflight.sh` green before you open it.
- Say what you changed, how you checked it, and what you did *not* check.
- CI must be green before review; a red `deadcode` usually means an export nothing imports yet.
