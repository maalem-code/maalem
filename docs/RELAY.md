# The Maalem hosted service ("relay")

`packages/relay` is an optional service you host yourself. It lets a person sign in with GitHub, attach their daemons to their
account, and find their sessions again from a phone, wherever the daemon runs (behind a home or office NAT, no port to open).

It does **not** run agents, store code or keep transcripts. It knows: who the accounts are (GitHub id and login), which daemons
belong to whom, whether they are online, and a one-line summary of their sessions (title, state, agent). The rest goes
peer to peer between the person's page and their daemon.

## Pieces

| Piece | What it does |
|---|---|
| Sign-in | GitHub OAuth web flow, identity only (`read:user`, no repository access). A signed, HttpOnly cookie carries the session. |
| Pairing | Device-flow style: the daemon asks for a code (`ABCD-EFGH`), a signed-in person approves it on the website, the daemon collects its token (shown once; only its SHA-256 is stored). |
| Presence | Each daemon keeps a WebSocket (`/daemon/ws`, bearer token) and pushes its session summaries. Pages (`/app/ws`, cookie) get the list of their daemons live. |
| Signalling | The service forwards signalling messages (offers, answers, ICE candidates) between a page and its daemon (accounts only reach their own daemons). Nothing uses them yet. |
| STUN | Built-in UDP server (RFC 5389 Binding), so the two ends learn their public address and port. |
| Relay | Frames of the daemon's own protocol go through the service (`RELAY_FALLBACK=off` forbids it, which today means no remote access). Not end-to-end encrypted: whoever runs the service could read them. |

## Using it

1. On the daemon (admin): Settings → Application → *Hosted service*, enter the service address, *Attach*. A code appears with a link.
2. Open the link, sign in with GitHub, approve the code. The daemon connects (outbound only) and shows *online*.
3. From the phone, open the service's address, sign in with GitHub, pick the daemon: the page is the same Maalem UI, served by the
   service (`RELAY_UI`, the repository's `packages/ui/dist` by default), talking to the daemon through relayed frames.

The daemon serves such a page as the account that paired it. Detach from the same settings section (or remove the daemon on the service).

## Status of the pieces

- Page ⇄ daemon traffic currently always goes through the service's relay (frames over WebSocket). The signalling messages and the STUN
  server are in place for a direct WebRTC connection, but no WebRTC stack is wired in the daemon yet, so there is no direct path.
- That means the service can read the traffic (it is TLS to the service on both sides, not end-to-end). Host it yourself, or do not use it for work you would not show its operator.

## Running it

```bash
export RELAY_PUBLIC_URL=https://relay.example.com      # how people and daemons reach it (behind a TLS proxy)
export GITHUB_CLIENT_ID=...                            # a GitHub OAuth App whose callback is $RELAY_PUBLIC_URL/auth/github/callback
export GITHUB_CLIENT_SECRET=...
export RELAY_SESSION_SECRET=$(openssl rand -base64 32) # required behind https: signs the cookie
export MONGODB_URI=mongodb://localhost:27017/maalem_relay
bun run relay
```

Optional: `RELAY_UI` (folder of the UI build to serve), `PORT` (8080), `RELAY_STUN_PORT` (3478, `0` turns the built-in STUN server off), `RELAY_STUN_URLS` (comma-separated, replaces the
built-in one in what peers are told, for example `stun:stun.example.com:3478`), `RELAY_FALLBACK=off`, `MONGODB_DB`.
Without `MONGODB_URI` everything is kept in memory (tries it out, forgets it all at restart).

The UDP port of STUN must be reachable from the internet. The HTTP port must sit behind TLS (the cookie is `Secure` when the public URL is `https://`).

## MongoDB

Collections: `users` (unique `githubId`), `daemons` (unique `tokenHash`, index `ownerId`), `pairings` (TTL index: removed a day after they expire).
Documents never hold a secret in clear: tokens and pairing secrets are stored as SHA-256 hashes.

## Not verified yet

Run against a real MongoDB server (the Mongo store has the same contract tests as the memory store, enabled with
`MAALEM_TEST_MONGO_URL`, but none was available when it was written) and against real GitHub.
