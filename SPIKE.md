# Maalem — spike (phase 0)

Goal: check that a TypeScript daemon can be an **ACP client** that drives a real agent
(Claude Code through its ACP adapter), one **git worktree per session**, and exposes
the live transcript, approvals and diff to a web page.

## Run it

Stack: **Bun** (package manager + daemon runtime), TypeScript, **Vue 3 + Vite + Pinia + Tailwind v4 + shadcn-vue (Reka UI)**,
zod for the shared protocol.

```bash
bun install
bun run build:ui                                   # builds packages/ui -> packages/ui/dist
bun run daemon -- --repo=/path/to/a/git/repo       # http://127.0.0.1:4317 (serves the built UI)
bun run e2e /path/to/repo                          # headless end-to-end check
bun scripts/resume-e2e.ts /path/to/repo            # restart + resume test (clean stop and SIGKILL)
bun run typecheck                                  # daemon + protocol + UI (vue-tsc)
(cd packages/ui && bunx vitest run)                # unit tests (diff parser, hunk splitting, Shiki)

# UI dev with hot reload (UI on :5173, proxied to the daemon):
MAALEM_ALLOWED_ORIGINS=http://localhost:5173 bun run daemon -- --repo=...
bun run dev:ui
```

Data (SQLite, WAL) lives in `~/.maalem/maalem.db`; override with `MAALEM_DATA=/some/dir`.

Requires a working local Claude Code login (the adapter reuses it). The daemon binds to `127.0.0.1`
only and rejects cross-origin WebSocket connections (`MAALEM_ALLOWED_ORIGINS` adds exceptions).

## What is built

| Path | Role |
|---|---|
| `packages/protocol` | zod schemas for client->server messages, TS types for server->client (shared by daemon and UI) |
| `packages/daemon/src/git.ts` | worktree create/remove, diff against the session's base commit, status |
| `packages/daemon/src/store.ts` | SQLite repository (`bun:sqlite`, versioned migrations): `sessions` + `events` tables |
| `packages/daemon/src/session.ts` | worktree + (while running) one ACP agent process; persisted event log; permission queue; `restore()` / `resume()` / `suspend()` |
| `packages/daemon/src/main.ts` | HTTP (static UI, `/api`, `/mcp`) + WebSocket; validates every incoming message with zod, then dispatches to `handlers/` |
| `packages/daemon/src/app.ts` | the daemon's in-memory state (sessions, pages, push helpers, workspaces, extensions) |
| `packages/daemon/src/handlers/` | what each client message does, one file per domain; typed so that each protocol message has exactly one handler |
| `packages/ui` | Vue 3 app: Pinia store (`stores/maalem.ts`), transcript builder, unified-diff parser, `lib/highlight.ts` (Shiki), shadcn-vue components, `Markdown.vue`, `DiffView.vue`, `CodeView.vue` |
| `scripts/spike-e2e.ts` | headless check: create session, auto-approve, read diff, verify replay |
| `scripts/resume-e2e.ts` | spawns the daemon, restarts it (SIGINT then SIGKILL) and checks persistence + resume |

## Verified on Bun (SDK `@agentclientprotocol/sdk` 2.15.0, adapter `@agentclientprotocol/claude-agent-acp` 0.117.1)

- Spawn adapter, `initialize`, `session/new`, `session/set_mode`, `session/prompt`: OK (~1 s to a ready session).
- Streaming `session/update` (message chunks, tool calls, plan) mirrored to the UI.
- Two sessions in parallel, each in its own worktree on branch `maalem/<id>`.
- Approval round trip from the browser (`session/request_permission` -> button -> agent continues).
- Live diff (`git add -N . && git diff <base>`) refreshed after each completed tool call and at turn end.
- Event replay with per-session cursors: a fresh client received 63/63 events.
- The daemon runs on **Bun 1.4** (ws, child_process, web-stream interop, worktrees all fine). The adapter is still
  spawned with `node` (it is a Node program).
- Vue UI end to end in the browser: session list with states, transcript, approval card (approve -> tool runs),
  Review tab with per-file diff, line numbers and +/- totals.

## Persistence and resume (added after the first spike)

- Every session row and every event is written to SQLite as it happens (`events` is the append-only log, `seq` per session).
- Clean shutdown (SIGINT/SIGTERM) *suspends* sessions instead of closing them: agents are stopped, state becomes `suspended`.
  The desktop app asks for it with a `shutdown` line on the stdin of the daemon it started (`--stdin-control`), because on Windows a signal ends the process at once
  and the sessions would not come back by themselves. It waits for the exit (killed after 20 s) before quitting or installing an update.
- On start the daemon restores all sessions from SQLite as `suspended` (history replayable, worktree and diff intact).
  A turn or approval interrupted by a crash is closed explicitly in the log (`interrupted`, `permission_resolved` with a reason).
- `resume()` (button "Reprendre", or simply sending a message) restarts the adapter and calls **`session/resume`** with the stored
  agent-side session id: the agent keeps its context without replaying history to us. Fallbacks: `session/load` (replayed
  updates are dropped), then a fresh `session/new` flagged by a `context_lost` event.
- `resume-e2e.ts` result: all checks pass: same id after restart, state `suspended` and resumable, 42/42 events replayed,
  diff still shows the agent's file, the agent answers "pamplemousse" to a question about an earlier turn, a SIGKILL during a
  pending approval leaves the session `suspended` with no orphan approval and no orphan agent process, and the session
  answers normally after the crash.
- Same flow checked by hand in the Vue UI (suspendue badge, Reprendre button, agent remembers "kumquat").

## Syntax highlighting, Markdown, code browser

- **Shiki 4** with the Oniguruma engine (WASM, inlined in a lazy chunk; with the JavaScript one a single Go comment froze the page for half a minute) and every language it has, each a lazy chunk. Theme `github-dark-default`.
  Language comes from the file extension (or the fence name in Markdown). Unknown language or huge input (>300 kB): plain text, never an error.
- **Diffs**: parsed to files/hunks/lines with numbers; colours arrive after the plain diff is shown. Each hunk is tokenised as two small
  documents (old side, new side) so multi-line constructs inside a hunk colour correctly; results are cached by a content hash.
- **Agent messages**: Markdown via `marked` (GFM) then **DOMPurify** (agent output is untrusted; links forced to `_blank` + `noopener`).
  Fenced code blocks are highlighted with Shiki, the rest is plain until the language chunk has loaded.
- **Code tab**: read-only file list (`git ls-files -co --exclude-standard`) + highlighted viewer, refreshed live when the diff changes.
  The daemon refuses any path that resolves outside the worktree (lexical `..`, absolute paths, symlinks): checked by hand against
  `../../../../etc/hosts`, `/etc/hosts` and a symlink to `/etc/hosts`.
- Fonts are self-hosted (`@fontsource-variable/geist*`). The shadcn init had added a Google Fonts `@import`, removed so the page makes
  no third-party request.
- Unit tests (Vitest): language resolution, diff parsing/line numbers, hunk grouping, Shiki tokenisation, HTML escaping, diff/token alignment.

## Review comments (human -> agent), persistent

- In the Review tab, hover a diff line and click the bubble to comment it (added/context lines anchor on the new file, deleted lines on the
  old one). Comments are **stored by the daemon in SQLite** (table `comments`, migration v2, cascade with the session): they survive a
  reload and a daemon restart and are shared by every connected client (broadcast `comments` message).
- Lifecycle: `open` (to send) -> `sent` (the agent accepted the review prompt; set from a `Session.prompt` callback, so a refused or failed
  prompt leaves them open) -> `resolved` (a human decision, reversible). Protocol: `comment_add` / `comment_delete` / `comment_status` / `review_send`.
- `review_send` is built **by the daemon** from the stored open comments (`review.ts`): one prompt grouped by file, sorted by line, each
  comment quoting its code line, plus an optional general remark. Refused when the agent is busy or nothing is open; a suspended session resumes.
- **Re-anchoring** (UI, `lib/review.ts`): a comment sticks to its line if side, number and text match; if the code moved it follows the
  same text (nearest line, flagged "ligne déplacée"); if the code changed or left the diff it moves to an "Hors du diff actuel" list
  (usually: the agent fixed it) where it can be resolved or deleted. Resolved comments are hidden behind a toggle.
- Verified: `bun scripts/review-e2e.ts <repo>` (real agent): shared between two clients, validation, delete broadcast, survives SIGINT restart,
  becomes `sent` only on acceptance, second send refused while busy, exactly one prompt reached the agent, agent applied the comment, resolve/reopen,
  cascade on session removal. Also unit tests (daemon: formatter + SQLite; UI: anchoring) and a browser check (comment still there after reload).
- Known limits: no author/identity on comments (needs auth first), no edit-in-place, comments aren't linked to the event that sent them,
  the review shows in the transcript as a plain user message, comments anchor only to diff lines (not to untouched code in the Code tab).

## Repositories, tasks, several repositories per session

- **Repo registry** (`repos`): a git repository is registered once (by top-level path, name = folder name made path-safe and unique) and reused.
  Maalem never writes into the source repository: every session works in its own worktrees. This is NOT a sandbox: an agent can still write elsewhere on the machine (observed: an agent told to create a file in a repo it did not mount wrote it straight into that repo's main checkout).
- **Session = N mounts** (`mounts`): one worktree + branch `maalem/<id>` per repo. One repo: the agent runs inside the worktree, paths are plain.
  Several repos: the agent runs in `<data>/sessions/<id>/` holding one worktree per repo (`<name>/`), and every path the UI and the daemon exchange is qualified
  `<repo>/<path>` (diff, file list, file read, review comments). Each repo is diffed against its own base commit (`diff` message = one part per repo).
- **Tasks** (`tasks`, `task_repos`): a title, a description, a status (open/done) and a repo scope that may span several repos. A task groups several sessions
  (e.g. one on `back`, one on `front`, or one on both); sessions can be attached/detached later; deleting a task keeps its sessions.
- Safety: a repo mounted by a session cannot be removed; a repo can only be mounted once per session; unknown repos, paths escaping a mount, unqualified
  paths in a multi-repo session and non-git folders are refused; closing a session with removal deletes every worktree, every branch and the session folder.
- Migration v3 turned each pre-existing single-repo session into one registered repo + one mount (tested on a v2 database, and on the demo data in the browser).
  The legacy `sessions.repo_root/worktree_dir/branch/base` columns remain (NOT NULL in SQLite) and mirror the first mount; `mounts` is the source of truth.
- UI: sidebar sections Tasks and Repos, task page (scope, sessions, new session pre-filled with the scope), repo page, new-session form with repo checkboxes and
  task selector, diff grouped by repo, header showing every repo of the session.
- Verified: `bun scripts/multirepo-e2e.ts` (real agent, real git, 24 checks: registry, task, two-repo session, qualified paths, traversal refusals, untouched sources,
  restart + resume with both repos visible, detach/delete task, full cleanup), earlier e2e suites still green, model/migration unit tests, browser walk-through.
- Not done: read-only mounts (a repo the agent may read but not change: cannot be enforced, the adapter writes files itself), workspaces as a grouping layer above repos,
  cross-session coordination (contracts, shared branch names per task, merge order, messages between sessions with approval), merge/PR creation from a task,
  a per-task combined review across sessions, detecting repo moves/renames on disk.

## Coordination between the sessions of a task

- **The human is the router.** Agents never talk to each other directly. Each session gets an MCP server (HTTP, served by the daemon at `/mcp/<session>`,
  `Authorization: Bearer <per-session token>`, loopback Host only, plain JSON replies) with four tools:
  `peers` (other sessions of the task), `send_message(to, text)`, `contract_get`, `contract_propose(content, summary)`.
  `send_message` and `contract_propose` only create a **handoff** in state `pending`; they return at once ("queued, carry on").
- **Approval**: the task page lists pending handoffs (sender -> recipient, text; contract proposals as a line diff against the current version, with a warning if the contract
  moved since the proposal was written). The human approves (optionally after editing the text) or rejects with a reason. A decision can only be taken once.
  Rejections are reported to the sender as a prompt, with the reason; an approved contract proposal tells the proposer too.
- **Delivery**: approved text goes to the recipient's `inbox` (SQLite, so it survives restarts) and is handed over as ONE prompt when the session is idle or suspended
  (suspended ones are resumed); a busy session is never interrupted, its messages wait for the end of the turn.
- **Contract**: per task, append-only versions (`contracts`). Written by the human (optionally telling the sessions) or by an approved proposal. Nothing is ever rewritten.
- Bounds: a session cannot have more than 10 pending proposals; texts are capped (20k message, 100k contract); recipients must be live sessions of the same task;
  the MCP endpoint refuses missing/wrong tokens, unknown sessions and non-loopback hosts.
- Calling our own tools does not trigger the agent's permission prompt (their real gate is the handoff approval). That is decided on the tool's identity from the adapter
  (`mcp__maalem_<random>__*`, the server name is random per daemon run), never on tool arguments, so a repo's `.mcp.json` or an injected prompt cannot borrow it.
- Verified with real agents (`bun scripts/coordination-e2e.ts`): token checks, message queued and not delivered before approval, human-edited text delivered, receiver acted on it
  (and replied through `send_message` on its own), rejection reported with reason, contract proposal -> version 1 -> peer told, human edit -> version 2 read by the peer through the tool,
  identical save refused, restart keeps handoffs and contract history, double decision refused. Unit tests cover the coordinator, JSON-RPC layer and store.
- Findings: the agent inherits the user's own MCP connectors (the same Slack/Gmail/etc. as their Claude Code), as already noted for Bash. Agents answer each other readily, so the
  approval queue can grow: the cap above and the per-task view are the first defences, batching/auto-approve rules for trusted phrases would be next.
- Not done: ordering sessions (back must merge before front), shared branch naming per task, merge/PR creation, an OpenAPI-aware contract (it is free text today), messages from a
  session to the human only (a "question" tool), notifications outside the browser tab, delivering to a session that failed.

## Delivering a task (order, commit, push, pull request, merge)

- **Order**: each task has an ordering of its sessions (new sessions land last; arrows in the UI reorder them, `task_order`). A session blocks the later ones until each of its
  repositories is *delivered*: pull request opened or merged locally (sessions with nothing committed or modified do not block). Opening a PR or merging out of order needs an explicit "ignore the order".
- **Per repository of a session** (a session mounts N repos, each has its own branch `maalem/<id>`): `commit` (everything in the worktree except what .gitignore excludes, message written by
  the human) -> `push` (`git push -u <remote> <branch>`, never forced, remote chosen among the repo's real remotes) -> `pull request` (GitHub CLI `gh pr create --head --base --title --body`,
  arguments passed as an array, so no shell is involved; uses the user's own `gh` login; base = the branch checked out in the source repo) or **local merge**.
- **Local merge** = `git merge --no-ff` of the session branch into the branch checked out in the *source* repository. Before touching anything, `git merge-tree --write-tree` predicts conflicts
  (shown as a badge, merge refused). It also requires the source checkout to have no uncommitted changes to tracked files and not to be on a detached HEAD. On failure the merge is aborted.
- Git operations on the same source repository are serialised; they are refused while the agent is working (it would race with its edits); nothing here is exposed to agents.
- State (`deliveries`: open / pushed / pr / merged, remote, PR URL) is in SQLite and survives restarts; the git facts (dirty, commits ahead, mergeable) are re-read live.
- Verified: `bun scripts/delivery-e2e.ts` (real agents, two repos with local bare remotes, fake `gh` via `MAALEM_GH`): default order, reorder, guards (push before commit, PR before push),
  commits with the human's message, branches on the remotes, PR refused while an earlier session is undelivered, PR bodies with shell metacharacters not executed, PR URLs kept across a restart,
  local merge with a merge commit, no double merge. `delivery.test.ts` covers the git layer on real temporary repos (conflicts, dirty/detached source, .gitignore, no remote, gh missing or silent).
- Not done: rebasing a session on the target branch from the UI (a conflict must be fixed by asking the session's agent), waiting for / reading CI, merging the PR itself (done on the forge),
  GitLab and others (only `gh`), squash strategy, deleting branches and worktrees after merge, a per-task combined review, a signed-commit identity per user (uses the machine's git config).

## Accounts, authentication, authorship

- **Everything but the static bundle needs a login.** Each person has a personal token (`mlm_` + 256 random bits), stored only as a SHA-256 hash. The browser logs in once
  (`POST /api/login`, same-origin only) and gets an `HttpOnly; SameSite=Strict` cookie (`Secure` when the request came through an HTTPS proxy); scripts send `Authorization: Bearer`.
  The WebSocket upgrade is refused without a valid token **and** a same-origin page (so a stolen-cookie cross-site page does not work either). `/api/config` is no longer public.
- **First start**: the daemon creates one admin (`MAALEM_OWNER`, else the OS user name), prints a one-time login link (`/#token=…`, which the UI consumes and removes from the address bar)
  and writes the token to `<data>/owner.token` (0600). The file is deleted as soon as that token is rotated or revoked.
- **Roles**: `admin` (team, repositories) and `member` (everything else: sessions, review, coordination approvals, delivery). Sessions can be removed, and comments deleted, only by their author or an admin.
  Invariants: names unique among active users, the last admin cannot be demoted or revoked.
- **Revocation and rotation are immediate**: the user's open pages are closed (code 4401), the account is re-read at every message, the old token stops working. Revoked users stay in the table
  so their name remains on what they did; a name can be reused afterwards.
- **Brute force**: 10 failed logins per address in 5 minutes, then HTTP 429 (even for the right token) until the window passes. Tokens are long random strings, so this is belt and braces.
- **Authorship** is recorded for: who started a session, who wrote each prompt (event `user_prompt.by`), review comments (`author`), who approved or rejected each handoff (`decided_by`),
  contract versions (`user:<id>`), and commits (git *author* = the user's name and e-mail when set; the committer stays the machine's git identity). Pull requests are opened with the machine's `gh` login, so they
  carry that account, not the user's. Presence (who is online) is shown in the Team page and the sidebar.
- **Remote use**: `MAALEM_HOST` can bind another interface. A warning is printed because tokens then travel in clear text unless an HTTPS reverse proxy fronts the daemon (forward `X-Forwarded-Proto`
  so the cookie is `Secure`, and add the public origin to `MAALEM_ALLOWED_ORIGINS` if the proxy rewrites `Host`). The MCP endpoint used by agents stays loopback-only with its own per-session tokens.
- Verified: `bun scripts/auth-e2e.ts` (no LLM, real daemon: 40 checks over HTTP, cookies, WebSocket refusal cases, roles, authorship including a real commit, rotation/revocation closing pages, rate limit,
  restart) and `auth.test.ts` (tokens, cookies, limiter, team invariants, permissions, migration v6 from a v2 database). The other e2e scripts now authenticate with the owner token.
- Limits: tokens do not expire (rotate or revoke); no SSO/OIDC; no per-repository or per-task permissions (every member sees and can supervise every session); no audit log screen yet (the data is in the event log
  and tables); agents still inherit the machine user's own Claude configuration and file access, which is the real trust boundary of this tool: a member can make an agent do anything the daemon's OS user can.

## File explorer (Code tab)

- Collapsible **tree** (directories first, single-child chains merged: `src/components`), **fuzzy "go to file"** search (subsequence match scored for consecutive letters, word starts / camelCase,
  hits inside the file name, shorter paths; matched letters highlighted), keyboard navigation (`/` focuses the search from anywhere in the tab, arrows, Home/End, Enter, Left/Right to fold,
  Esc clears), collapse-all / expand-all, open state remembered per session.
- **What changed is visible**: the daemon reports files added (A, untracked included) or modified (M) since the commit the session started from (`git diff --name-status <base>` + untracked, per
  mount, committed and uncommitted edits alike). The tree marks them (A green, M amber), shows a count on directories, can filter to "modifiés" only, and the viewer says so for the open file.
  On first sight of a session the directories where the agent worked are open; opening a file from anywhere reveals it in the tree.
- Still read-only, still confined to the worktrees (same server-side checks as before); no language server, no go-to-definition (by design).
- Tests: `filetree.test.ts` (tree building, merging, change counts, flatten/ancestors, scoring and ranking, highlight runs) and one more check in `multirepo-e2e.ts` for the A/M report with qualified paths.
- Not done: file-content search (grep), opening a file at a diff line from the Review tab, a "previous/next changed file" shortcut, virtualised rendering for trees of tens of thousands of files.

## Preview panel (Aperçu tab)

Three sub-tabs, all per session.
- **Services**: the local servers the session started (listening TCP sockets whose process working directory is inside the session's worktrees, read with `lsof`, refreshed every 5 s;
  Maalem's own port is hidden, other local ports are listed apart) and **Docker containers** (through the user's own `docker` CLI). A container is attributed to the session when its compose
  project folder, or a bind mount, lies in the session's worktrees. Only those can have their logs read or be started/stopped/restarted from here (container id validated, re-checked server-side);
  the machine's other containers are shown read-only.
- **Web**: an iframe on the chosen server. It is only ever loaded from the *browser* (so remote use needs a port forward, `ssh -L`), only for loopback addresses, and **never for Maalem's own origin**:
  a framed page on our origin could talk to the daemon with the user's cookie, so the UI refuses it (the framed servers have another port, hence another origin). Sandboxed, no referrer.
- **API**: an OpenAPI 3 / Swagger 2 explorer (file of the worktree, JSON or YAML, or a local URL; `$ref` resolved locally only, remote references never fetched; example bodies generated from schemas, recursion-safe)
  and a Postman-like client: operations grouped by tag with filter, path/query/header parameters, body, response with status, time, size, headers and pretty JSON; per-session history in the browser's
  localStorage with credential headers blanked.
- **The HTTP client runs in the daemon and is fenced to this machine**: `localhost`, `127.x.x.x`, `::1` only (so no cloud metadata, no internal network), http(s) only, no credentials in the URL, never Maalem's own
  port, `Cookie`/`Host`/`Content-Length` stripped from what the user sends, redirects shown but not followed, 20 s timeout, 1 MB request and 2 MB response caps, binary bodies not displayed.
- Verified: `bun scripts/preview-e2e.ts` (real daemon, no LLM: a server started from the worktree is attributed, a stranger is not, Maalem's port hidden, 121 real containers listed none attributed, logs/stop of foreign
  containers refused, malformed ids refused, fence cases 169.254.169.254 / example.com / own port / file://, closed port message, YAML from the worktree, JSON from the app, path traversal refused) and
  `preview.test.ts` (lsof parsing and attribution with a real child process, docker attribution rules, fence matrix, HTTP client behaviour incl. redirect/binary/truncation, OpenAPI summaries incl. Swagger 2, recursion, remote $ref) and
  `apirequest.test.ts`. Checked by hand in the browser: services, web iframe, spec loading, request/response.
- Not done: **Android emulator and native webviews** (they need a screen-streaming layer, e.g. scrcpy/WebRTC, a project of its own), a reverse proxy on a separate origin so previews work remotely without a port forward,
  WebSocket/SSE in the API client, collections shared between members, environments/variables, importing Postman collections, `docker compose up` from the UI, container shells, non-Linux/macOS hosts without `lsof`.

## Workspaces

A **workspace** is a named set of repositories (migration v7: `workspaces`, `workspace_repos`, `workspace_id` on sessions and tasks). The UI opens on "create a workspace", then
"add one or more committed repositories" (folder picker over the daemon machine's directories, or a path, or one already known to Maalem), then "create a session". The sidebar, tasks and new-session
form are scoped to the current workspace; a session mounts all of the workspace's repositories by default, or a subset, never a repository outside it.
- Admin only: create / rename / delete a workspace, add / remove its repositories, browse folders. Deleting needs the workspace to hold no sessions or tasks; removing a repository needs no session of the workspace to mount it.
- Repositories stay registered once, globally (the registry), and can be shared by several workspaces.
- Old data and callers that predate workspaces (`--repo`, e2e scripts sending `repo`/`repoIds`) are adopted automatically: the daemon finds a workspace containing those repositories or creates one named after them.
- Verified by `scripts/preview-e2e.ts` (creation, duplicate name refused, add by path without duplicating the registry entry, empty workspace cannot start a session, rename, delete) and in the browser
  (first-run welcome, creation, adding a repository, existing sessions adopted into a workspace).

## Desktop shell (Electron)

`packages/desktop`: a thin Electron window on a daemon, not a re-implementation. The daemon needs Bun (`bun:sqlite`), which Electron's Node cannot run, so the shell **spawns the daemon as a Bun child process**
(or attaches to one already listening on the port, or to `MAALEM_URL` for a remote one). Same UI, same WebSocket, same auth: nothing in the UI knows it is in Electron.
Page hardening: `contextIsolation`, `sandbox`, no `nodeIntegration`, no preload, permission requests denied, window-open/navigation outside the daemon's origin goes to the system browser.
The owner token is written as an HttpOnly SameSite=Strict cookie (never in a URL). Verified by launching it against a scratch daemon and driving it over the Chromium debugging port: signed in at once,
`require`/`process` undefined in the page, closing the window stops the daemon it started and leaves another daemon alone.
Packaging, signing and updates: `docs/RELEASING.md` (the app ships its own Bun). Not done: signing on Windows, native notifications, window-state memory,
a native folder picker (the daemon may be remote, so the in-app picker stays).

## Chat: options, usage, approvals

Everything comes from what the agent already says over ACP; Maalem invents nothing.
- **Options (model, effort, permission mode, fast…)**: the adapter lists them as `configOptions` (new/load/resume responses and `config_option_update`). The composer footer shows model / effort / mode as selects and the rest in a popover;
  changing one sends `session/set_config_option` (only between turns). "Stop asking" modes (`auto`, `bypassPermissions`) are admin-only, enforced by the daemon, not just hidden in the UI.
- **Usage**: `usage_update` gives context used/size and the session's cost; the turn response gives tokens (input/output/cache). Folded from the event log by `lib/sessionmeta.ts`, so it survives restarts.
- **Account limits**: the unstable `quota/status` request (and `quota/status_update` pushes) returns pools and meters (5-hour window, weekly, per-model weekly, extra usage) with percentages and reset times; read when the panel opens.
- **Approvals**: a card says what the agent wants (run a command / edit a file…) and shows the command or the diff itself; Autoriser / Toujours autoriser / Refuser; once decided it collapses to one line.
- Verified by `scripts/preview-e2e.ts` against the real adapter (model list, model and effort change, unknown option refused, quota read) and in the browser with a real permission request.
- Not done: queued messages during a turn, per-message token counts, quota history, choosing the model before the first message of a session.

## Findings that change the design

1. **The adapter starts in `auto` mode** (Claude decides permissions itself). Maalem must force
   `default` ("Manual") at session creation. Done via `MAALEM_MODE` (default `default`).
2. **"Manual" does not mean "ask for everything".** `Write` was gated but Bash commands ran without a prompt.
   Cause (checked): the adapter inherits the user's Claude Code permission rules, and `~/.claude/settings.json`
   allows `Bash`. So the policy that applies is the user's, not Maalem's. A team product needs its own policy layer
   (and an isolated config) **and** a sandbox (container per session).
3. **ACP `fs/*` is not a boundary.** The adapter wrote files itself instead of calling
   `fs/write_text_file`, so the daemon's worktree scoping of fs requests enforced nothing. The agent
   process has the user's full disk access; worktree isolation is organisational, not a security boundary.
4. **The adapter inherits the user's Claude Code environment.** Sessions announced
   "Remote Control connected" with a claude.ai/code link, i.e. each session may be registered on the
   user's account. For a team product, run agents with an isolated config dir / explicit settings.
5. `git add -N .` (to show untracked files in the diff) mutates the worktree index. Acceptable here,
   but a cleaner approach is `git diff` against a temporary index or `git ls-files -o` + synthetic diffs.
6. The adapter was resolved to 0.117.1 while npm `latest` was 0.118.1; the version is pinned in `packages/daemon/package.json`.
7. Bun installs per-workspace, so the adapter binary is not in the root `node_modules/.bin`; the daemon resolves it with
   `import.meta.resolve` instead of a hard-coded path.
8. Each resume makes the adapter announce "Remote Control connected" again (same claude.ai/code session link). Part of finding 4.
9. Main JS bundle is ~510 kB (174 kB gzip) with Shiki core, marked and DOMPurify; languages are separate lazy chunks.

## Not tested yet

- The `context_lost` and `session/load` fallbacks (needs an agent that cannot resume, or a purged agent transcript).
- Several clients at once, multi-user auth, database growth (all events are loaded in memory at start; `agent_log`
  chunks are chatty), migrations beyond v1.
- `session/cancel` mid-turn, several pending approvals, `terminal/*` capability.
- Token/cost reporting, multi-repo sessions, other ACP agents (Gemini CLI, etc.).

## Next steps

1. Own permission policy + container sandbox per session; isolate the agent's Claude config (findings 2 and 4).
2. Code tab: file tree instead of a flat list, search in files, jump from a diff line to the file; side-by-side diff; inline review comments sent back to the agent.
3. Data model: `repo`, `workspace`, `task`, session mounts (N repos per session), `repo.yml` / `workspace.yml`.
4. Lazy-load old events and prune `agent_log` if the database grows.
