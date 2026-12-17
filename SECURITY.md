# Security policy

Maalem runs coding agents on your machine and exposes a daemon over HTTP and WebSocket, so security reports matter.

## Reporting a vulnerability

Please **do not open a public issue**. Use GitHub's private reporting: the repository's **Security** tab → **Report a vulnerability**. Include what you found, how to reproduce it, and the impact you see.

We aim to acknowledge a report within a few days and to agree on a fix and disclosure date with you.

## Supported versions

Maalem is pre-1.0: only the latest commit on the default branch is supported.

## What to know when running it

- Every account has a token; the daemon only stores its SHA-256 hash. Treat tokens, and the owner token file in the data directory (`owner.token`), as passwords.
- Do not expose the daemon on a network without TLS in front of it.
- **An agent is not confined to its worktree.** It inherits the Claude configuration of the user running the daemon (connectors, allowed commands). Run Maalem as a user, or in a machine, whose reach you accept an agent having. Permission modes that stop asking (`auto`, `bypassPermissions`) can only be set by an administrator.
- Previewed pages must not be same-origin with Maalem, and the daemon's HTTP client is limited to loopback.

The full list of protections and known limits is in [SPIKE.md](SPIKE.md).
