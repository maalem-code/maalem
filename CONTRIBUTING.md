# Contributing to Maalem

Thanks for helping. Maalem is an IDE where you **supervise coding agents instead of coding** (see the [README](README.md) and [SPIKE.md](SPIKE.md) for the design).

## Setup

You need [Bun](https://bun.sh), `git`, and a Claude Code installation that is already signed in (the ACP adapter reuses it).

```bash
bun install
MAALEM_DATA=$(mktemp -d) bun run start   # throwaway data directory; prints a sign-in link
```

Use a scratch `MAALEM_DATA` when developing so you never touch your real sessions. Never point tests at a repository you care about: agents write to disk.

## Before you open a pull request

```bash
bun run typecheck
(cd packages/daemon && bun test)
(cd packages/ui && bunx vitest run)
bun run build:ui
bun run e2e:auth && bun run e2e:preview    # no agent needed
```

The other `e2e:*` scripts drive real agents (they need a signed-in Claude Code and a throwaway repository). Run the ones that touch what you changed and say so in the PR.

## Guidelines

- Keep a change focused; one concern per pull request.
- Add or update tests for behaviour you change (`packages/*/src/*.test.ts`, `scripts/*-e2e.ts`).
- The daemon is the authority: permissions, roles and path confinement are enforced there, never only in the UI.
- Anything that reaches the filesystem, the network or a process needs a clear threat model in the PR description. See the security notes in SPIKE.md.
- User-facing text is in French for now; code, comments and commit messages are in English.
- Commit messages: a short imperative summary, then the why.

## Reporting bugs and ideas

Open an issue with the templates. For security problems, do **not** open a public issue: see [SECURITY.md](SECURITY.md).

By contributing you agree that your contribution is licensed under the [MIT license](LICENSE) and that you follow the [Code of Conduct](CODE_OF_CONDUCT.md).
