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
| Presence | Each daemon keeps a WebSocket (`/daemon/ws`, bearer token) and pushes the names of its workspaces (no session titles or states). Pages (`/app/ws`, cookie) get the list of their daemons live. |
| Signalling | The service forwards the WebRTC offer, answer and ICE candidates between a page and its daemon (accounts only reach their own daemons). It is the only thing it carries once the connection is made. |
| STUN | Built-in UDP server (RFC 5389 Binding), so the two ends learn their public address and port. |
| TURN (optional) | With `RELAY_TURN_URLS` and `RELAY_TURN_SECRET` the service hands out short-lived TURN credentials (coturn's REST scheme, HMAC-SHA1) so that peers behind symmetric NATs can still connect. A TURN server only sees DTLS-encrypted traffic. You run `coturn` yourself with the same `static-auth-secret`. |
| Relayed frames (off by default) | `RELAY_FALLBACK=on` lets the service carry the plaintext frames when no direct path opens. The service can then read everything; leave it off unless you trust its operator. |

## Using it

1. On the daemon (admin): the account button (bottom of the left bar) → *Hosted service*, enter the service address, *Attach*. A code appears with a link.
2. Open the link, sign in with GitHub, approve the code. The daemon connects (outbound only) and shows *online*.
3. From the phone, open the service's address, sign in with GitHub, pick the daemon: the page is the same Maalem UI, served by the
   service (`RELAY_UI`, the repository's `packages/ui/dist` by default), talking to the daemon over a direct WebRTC data channel (the service only introduces them).
   The service's build of the interface may differ from the daemon's, so once connected the page asks the daemon for its own build over the channel (`ui_file`), keeps the start files in the Cache Storage, and a service worker (`ui-sw.js`) serves it from then on, fetching any other asset from the daemon the same way: the page runs the interface that matches the daemon. A daemon too old to answer gets the service's own build. The adopted build runs on the service's origin, so a daemon you pair is trusted with your service session as much as the page is: pair only your own machines.

The daemon serves such a page as the account that paired it. Detach from the same settings section (or remove the daemon on the service).

## Status of the pieces

- Page ⇄ daemon traffic is a WebRTC data channel (ICE with the built-in STUN, DTLS encryption between the two ends). The page offers, the daemon
  (`werift`, a pure TypeScript stack, in `rtc-peer.ts`) answers; messages are cut into 16 KiB pieces (`protocol/src/rtc.ts`). Once the channel is open the page closes its connection to the service.
- The service carries no traffic: with the default settings it refuses frames. Where no direct path exists (both sides behind symmetric NATs, a firewall that blocks UDP) and no TURN server is configured, the page cannot connect and says so after 20 s.
- Verified: real WebRTC on loopback (unit tests, `bun run e2e:relay` with werift as the page) and no frame reaching the service. Also verified: a real `coturn` (Docker, `bun run e2e:turn`) accepts the credentials the service hands out and carries the data channel with both ends restricted to TURN candidates (100 KB each way). Not verified: real NATs, the daemon's werift against real browsers over the internet.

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
built-in one in what peers are told, for example `stun:stun.example.com:3478`), `RELAY_FALLBACK=on` (allow relayed plaintext frames), `RELAY_TURN_URLS` (comma-separated `turn:`/`turns:` URLs) with `RELAY_TURN_SECRET` and `RELAY_TURN_TTL` (seconds, 3600), `MONGODB_DB`.
Without `MONGODB_URI` everything is kept in memory (tries it out, forgets it all at restart).

The UDP port of STUN must be reachable from the internet. The HTTP port must sit behind TLS (the cookie is `Secure` when the public URL is `https://`).

## MongoDB

Collections: `users` (unique `githubId`), `daemons` (unique `tokenHash`, index `ownerId`), `pairings` (TTL index: removed a day after they expire).
Documents never hold a secret in clear: tokens and pairing secrets are stored as SHA-256 hashes.

## Deploying with Docker Compose

`deploy/relay/` runs the whole thing: the service (with the web UI it serves), MongoDB, coturn (STUN + TURN) and Caddy (HTTPS).

```bash
cd deploy/relay
cp .env.example .env     # domain, public IP, GitHub OAuth App, two random secrets
docker compose up -d --build
```

Open on the machine: 80/tcp and 443/tcp (web), 3478/udp+tcp (STUN/TURN), 49160-49200/udp (TURN relayed traffic). coturn uses host
networking (Linux host); it refuses peers in private ranges, so it cannot be used to reach the machine's own network. The built-in STUN
server is turned off there (coturn answers STUN). Secrets live in `.env` only (git-ignored).

## Production: https://maalem.dev (CI/CD on OVH)

The deployment follows seniortech's model: Atmos + OpenTofu on the OVH project `sntns-application`, a Flatcar machine whose Docker daemon
answers on 2376 to TLS clients of the shared PKI (the certificate of the `sntns-application` state), and Docker Compose run from GitHub
Actions against that daemon. Nothing is copied to the machine: the images (`ghcr.io/sntns/maalem-relay`, `maalem-caddy`) are built
by the workflow, pulled with the workflow's own credentials, and the secrets only exist in the job's environment.

- `infrastructure/deployment/` (Atmos stack `production`): floating IP, security groups (SSH and Docker TLS, 80/443, STUN/TURN), the
  Docker daemon's certificate, Ignition (Flatcar, the admin's SSH key), the VM `maalem-1` (flavor `d2-2`, 25 GB), and the A record of
  `maalem.dev`. State: bucket `maalem-tfstate` of the project's Object Storage.
- `.github/workflows/deploy.yml`: pushing a tag `relay-v*` (on main, for example `relay-v0.2.0`) deploys the service; the desktop app's `v*` tags do not; by hand, from main or a tag, `service`, `infrastructure` (the machine) or `stack` (both),
  approved through the `production` GitHub environment.
- MongoDB is a container of the stack on the machine's disk (cache capped at 256 MB: the machine has 2 GB). **No backup is made**: the
  data are the accounts, the pairings and the daemons' presence, which people can recreate by signing in again.

Once, by hand:

1. In OVH (project `sntns-application`, Object Storage): create the bucket `maalem-tfstate` (region GRA) and an S3 user with access to it
   and to the buckets of `sntns-application-tfstate` (read).
2. A GitHub OAuth App: callback `https://maalem.dev/auth/github/callback` (identity only).
3. In the repository's `production` environment, the secrets: `OVH_S3_ACCESS_KEY_ID`, `OVH_S3_SECRET_ACCESS_KEY`,
   `OVH_APPLICATION_KEY`, `OVH_APPLICATION_SECRET`, `OVH_CONSUMER_KEY` (an OVH API token allowed to edit the zone `maalem.dev`),
   `RELAY_GITHUB_CLIENT_ID`, `RELAY_GITHUB_CLIENT_SECRET`, and two random values `RELAY_SESSION_SECRET`, `TURN_SECRET`
   (`openssl rand -base64 32`). Add required reviewers to the environment.
4. Run the workflow with `stack`: the machine is created, then the service started. Caddy gets its certificate on the first start.

## Not verified yet

Verified: the image builds, the stack's `relay` and `mongo` services start and the service answers behind a real MongoDB 8 (the store's
contract tests also pass against it, `MAALEM_TEST_MONGO_URL`); the Caddy image carries a valid Caddyfile; the Terraform components
validate, the Atmos stack loads and the workflow passes actionlint. Not verified: real GitHub sign-in, Caddy's certificates, coturn in the
compose file on a Linux host with a public IP (the `e2e:turn` test used a throwaway coturn on loopback), and the whole CI/CD: nothing was
applied, the shapes read from the shared PKI's state (`outputs.ca`, `outputs.clients.local`) are copied from seniortech's use of it, and
`docker compose` against a remote TLS daemon, the DNS record and Flatcar's boot on this machine are untested.

## Remote Web preview

To preview a web app running on the daemon's machine from anywhere, give the service a second host name pointing at it
(`PREVIEW_DOMAIN` with Docker Compose, `RELAY_PREVIEW_URL` otherwise). It serves a few static files; the app's content goes from
the daemon to the page over their direct connection, never through the service. Without it, the Web preview only frames
`localhost` of the browser's own machine.
