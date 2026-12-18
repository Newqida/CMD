# Contributing to Command Center

Thanks for helping. This file is the whole process: where the work happens, how to get a CMD of your own
to develop against, one command to run before you push, and the rules a change has to keep.

## Where the work happens

**Here.** This repository is the project, not a published copy of one, and a pull request that is accepted
is merged like any other — you keep the commit and the authorship.

It was not always so. Until December 2026 the work happened in a private installation and reached this
repository one release at a time, because the private history carried the addresses and host names of one
particular site. That history stays where it is; everything since is written here first. If you read the
old version of this file, or an issue that refers to patches being "applied rather than merged", that is
what it meant.

## Getting the code: SSH, not a token

Clone and push over **SSH**, on every machine — your own and every test machine CMD is installed on:

```bash
ssh-keygen -t ed25519 -C "$(hostname)"          # one key per machine; keep the one that is already there
cat ~/.ssh/id_ed25519.pub                       # add this at https://github.com/settings/keys
git clone git@github.com:Newqida/CMD.git
```

An existing `~/.ssh/id_ed25519` is never overwritten: that key is what the machine uses to reach
everything else, and `ssh-keygen` offering to replace it is the one prompt here worth reading. Check what
GitHub makes of it with `ssh -T git@github.com`, which answers by name when the key is in place.

The repository is public, so cloning and pulling need no key at all — it is pushing that has to prove who
you are, and that is where the roads differ:

| | SSH key | Fine-grained token | Classic token |
|---|---|---|---|
| set up | once per machine | per repository, per permission | one scope, every repository |
| expires | no | if you set a date | if you set a date |
| stored as | the private key, which never leaves the machine | plain text in `~/.git-credentials`, or retyped | the same |
| gets you | what your account can do | exactly the boxes you ticked | everything you own |

A token is for something that is not you — CI, a script, a service that should reach one repository and
nothing else. On a machine you sit at, it is a password with extra steps: it has to be stored somewhere
readable, it expires at the worst moment, and a fine-grained one pushes nothing until **Contents** is set
to *Read and write*, which is not the default. The failure then reads `Permission to …git denied to
<you>` — authentication that worked, on a token that was never allowed to write — and the owner of the
repository is left arguing with their own permissions matrix.

A test machine is where this bites hardest: it is reinstalled often, so whatever was typed there is typed
again. A key is generated once, its public half goes to GitHub, and nothing is ever pasted anywhere again.
Paste a token into a terminal prompt or a chat window and it is in the shell history and in that log —
rotate it rather than hoping.

## Without Docker

`sudo ./install.sh --native` installs the same CMD as systemd services — PostgreSQL and nginx from the
distribution, a pinned Node and VictoriaMetrics fetched and checked against a hash, four units. It is how
CMD runs on a machine where Docker is not wanted, and it is worth knowing about when changing anything in
these places:

- **A path the application reads must come from an environment variable.** In containers they are mount
  points (`/backups`, `/agent-ca`); natively they are folders inside the install. Every one of them is
  already a variable with the container path as its default — keep it that way, and add the native value
  to `scripts/native/environment.sh`.
- **nginx has one configuration, not two.** `scripts/native/nginx.sh` rewrites the container one; a second
  copy would drift from it silently.
- **A new service means a new unit** in `scripts/native/units/`, with the same sandbox the others have.

Both roads are tested the same way: `scripts/preflight.sh` and CI build and install CMD in containers, and
a native install is checked on a throwaway machine with systemd before anything here changes.

The agent is built for every platform in CI as well — Linux, Windows and macOS from one source tree, vetted
for each — together with its four packages, which are opened and checked for the files they should hold.
That last part exists because nothing built the packages on a schedule, and the `.rpm` had quietly stopped
building for months while the hub went on offering it: `rpm` refuses to package a file the spec did not
list, and `dpkg-deb` does not, so one road broke silently and the other did not.

## The roads in

There is one installer. Everything else is the first mile to it, and none of it may grow a second opinion
about how CMD is installed:

| Road | What runs it | What tests it |
|---|---|---|
| one command on a bare machine | `scripts/bootstrap.sh` | CI, "One command" — piped into `bash` with no terminal, the commit under test standing in for the release |
| Docker | `install.sh` | CI, "Fresh install" |
| systemd services | `install.sh --native` | CI, "Without Docker" — a real install on the runner |
| a container on Proxmox | `scripts/proxmox/create-ct.sh` | a stubbed `pct`/`pveum`/`pveam` run, and by hand on a node |
| Windows | `install.ps1` → WSL2 → `bootstrap.sh` | PowerShell parses it in CI; the rest by hand on Windows |
| a virtual machine | `deploy/cloud-init/cmd.yaml` → `bootstrap.sh` | CI parses the YAML and the script in it |
| the installer as a container | `deploy/installer/Dockerfile` → `install.sh` | CI builds it and has it prepare a site |
| a Mac as a server | `agent/install-macos.sh` | `GOOS=darwin` build and vet in CI; the rest by hand on a Mac |

`bootstrap.sh` decides which road this machine is on and then gets out of the way: it never writes `.env`,
never starts a container, never asks a question of its own. `create-ct.sh` makes the container and hands
the same `install.sh` the answers it took from the node it is standing on. So a change to how CMD is
installed belongs in `install.sh`, where both roads meet, and not in the mile before it.

Three roads cannot be driven in CI at all — a hypervisor, a Mac, a Windows — and for those the rule is
that everything which *can* be checked without the machine is: the Go build and vet for darwin, the
PowerShell parser for the installers, the YAML and the shell inside the cloud-init file, and bash 3.2
(the bash a Mac has) for anything a Mac runs. What is left needs the machine, and is said so plainly in
the commit that adds it rather than implied to be tested.

The Proxmox scripts cannot be tested on a hypervisor in CI, so they are tested against stubs that record
what they were called with — `pct create` arguments, the `/dev/net/tun` lines, which answers reached
`install.sh` — and then once by hand on a real node. When you change them, do both.

## A CMD of your own, in one command

You do not need a server, a hypervisor, or anything beyond Docker. CMD installs against nothing at all and
waits for machines to report themselves:

```bash
git clone https://github.com/Newqida/CMD.git && cd CMD
sudo env CMD_NONINTERACTIVE=1 CMD_SOURCE=none CMD_PORT=48000 bash install.sh --here
```

`--here` matters while you are working on CMD: without it the installer copies itself into
`/opt/command-center`, the standard place, and runs from there — so your edits in the clone would not be
what is running. For the same reason a second CMD beside the first needs `--here` and a `CMD_PORT` of its
own.

That writes `.env`, `site.json` and `inventory.json`, builds the images and starts seven containers. Sign
in at `http://127.0.0.1:48000`; the admin password was generated into `.env`, on the `ADMIN_PASSWORD` line,
and deleting that line after the first sign-in is a good habit. `scripts/smoke-test.sh http://127.0.0.1:48000 .env`
says whether the install is sound. The same command is the last job of CI, so if it fails for you on a
machine with Docker, that is a bug worth an issue.

Day to day, `docker compose up -d --build app` rebuilds just the application, and `docker compose logs -f app`
follows it. `docker compose down` stops the stack and keeps its data; **`down -v` deletes the database**,
which is rarely what anyone means.

For work that does not need the whole stack, the application alone is an ordinary Next.js project:

```bash
cd app && npm ci && npx prisma generate
npm run dev          # a development server, against the database from docker compose
npm test             # unit tests (Vitest)
```

Running two CMDs on one machine is fine — give the second one a different `CMD_PORT` and its own
`container_name` for each service in `docker-compose.override.yml`, or the two will fight over the names.

## Branches

| Branch | What it is |
|---|---|
| `main` | the last release, tagged `vX.Y.Z` |
| `dev` | what goes into the next release; `main` is always an ancestor of it |

A release moves `main` to the state of `dev` and tags it. Previews are tagged `vX.Y.Z-beta.N` on `dev`.
Branch your own work off `dev`, and keep the branch to one subject.

## Before you push: `scripts/preflight.sh`

CI runs five jobs. Everything in the first three of them runs locally too, in about two minutes:

```bash
scripts/preflight.sh              # checks the COMMITTED tree — what a push actually sends
scripts/preflight.sh --worktree   # checks your files as they are now
scripts/preflight.sh --fast       # skips everything that needs Docker
```

It checks: nothing site-specific or secret is committed, shell and Python syntax, device templates and the
example configs, every UI string present in all three languages, TypeScript types, lint, unit tests, dead
code, that the migrations apply to an empty database and match `schema.prisma`, and that the agent builds,
vets and tests for both Linux and Windows.

It needs `python3`, Docker, and `app/node_modules` (`cd app && npm ci` once). It also needs `.publish-deny`,
the list of a site's own strings (addresses, names) that must never reach the repository, kept outside git: without
it the check fails rather than quietly passing. A clone that belongs to no site says so with
`CMD_NO_PUBLISH_DENY=1 scripts/preflight.sh`. Green here means CI will be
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
- **A schema change comes with a migration.** `npm run db:migrate -- --name what_changed`. A migration added
  after `9_` needs a name that still sorts last — `a0_`, `a1_`, and so on — because Prisma orders them as text.
- **No secrets, keys or `.env` files**, ever, in any commit.

## Commits

```
<type>: <what changed>
```

`feat`, `fix`, `refactor`, `docs`, `test`, `chore`, `perf`, `ci`. Write them in English, including the body:
the code and its history are read by people who do not share a first language with you. Say what changed and
why when the subject is not enough, and keep one change to one commit where you can manage it.

## Pull requests

- Branch off `dev`.
- `scripts/preflight.sh` green before you open it.
- Say what you changed, how you checked it, and what you did *not* check. The last part is the useful one.
- CI must be green before review. A red `deadcode` usually means an export nothing imports yet; a red
  `migrations` means `schema.prisma` moved without a migration beside it.
- A review is about whether the change is right, not whether it is yours. Expect questions, and ask your own.

## Where things are

Start with [README.md](README.md) for what CMD is and [INSTALL.md](INSTALL.md) for a working installation
to develop against. Modules live in
`app/src/modules/<id>/`, device templates in `app/src/devices/templates/`, the agent in `agent/`.
