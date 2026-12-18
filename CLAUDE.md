# CLAUDE.md

Guidance for Claude Code (and any coding agent) working in this repository.

## Language rules (read first)

- **All code is in English**: identifiers, comments, log and error messages, test names, commit messages, branch names, PR titles and descriptions, and every new documentation file (`CONTRIBUTING.md`, `SECURITY.md`, `SPIKE.md`, …).
- **Exception 1: the user interface text is French** for now (labels, tooltips, toasts, empty states). Keep it French and consistent with the existing vocabulary (Dépôts, Sessions, Tâches, Équipe, Aperçu, Livraison…). Do not translate it unless asked.
- **Exception 2: `README.fr.md`** is the French copy of `README.md`. When you change one, change the other.
- Do not leave French in identifiers, comments or commit messages, even in code that renders French text.
- The maintainer talks to you in French; answer them in French, but write the repository in English.

## What Maalem is

An open-source, team-oriented IDE where the human **supervises coding agents instead of coding**. ACP (Agent Client Protocol) is at the core. One session = one agent process = one git worktree per repository. No language servers, no code editing by the user: the human reads, reviews diffs, comments, approves, and decides.

## Stack and layout

TypeScript everywhere. Bun for the daemon. SQLite (`bun:sqlite`, WAL). Vue 3 + Pinia + Tailwind v4 + shadcn-vue (Reka UI) + Shiki. Electron shell. Monorepo with Bun workspaces:

- `packages/protocol`: zod schemas shared by daemon and UI (client/server messages, events). Change the protocol here first.
- `extensions/*`: built-in extensions (`api` = the types, `claude-code`, `acp-custom`, `android`, `git`, `forge` (shared PR code), `github`, `gitlab`). See `docs/EXTENSIONS.md`.
- `packages/daemon`: `main.ts` is only the network (HTTP static UI, `/api/*`, `/mcp/<sessionId>`, WebSocket `/ws`, shutdown); `app.ts` holds the in-memory state and its operations (sessions, clients, push helpers, workspaces, extension host); `handlers/*.ts` hold what each client message does, grouped by domain (`session`, `workspace`, `task`, `review`, `preview`, `team`) and typed so that every protocol message must have exactly one handler. Also: ACP client (`session.ts`), store (`store.ts`), git (`git.ts`), review, coordination, delivery, auth, previews, `http-utils.ts`.
  **Adding a client message:** schema in `packages/protocol`, handler in the matching `handlers/` file (the compiler lists what is missing), UI side in `stores/maalem.ts`.
- `packages/ui`: the web UI (`stores/maalem.ts`, `components/`, `lib/`).
- `packages/desktop`: thin Electron shell (`dist/main.cjs`). Packaged by electron-builder with `scripts/stage-desktop.ts` (bundled daemon + Claude adapter + UI + Bun in `resources/`); releases via `.github/workflows/release.yml` on `v*` tags, see `docs/RELEASING.md` (unsigned; only macOS arm64 was run locally).
- `scripts/`: end-to-end scripts (`*-e2e.ts`) and `login-link.ts`.
- `SPIKE.md`: architecture, security model, verified behaviour, known limits. Update it when you change those.

## Commands

```bash
bun install
bun run start                      # builds the UI, starts the daemon on :4317 (data in ~/.maalem)
MAALEM_DATA=$(mktemp -d) bun run start   # throwaway data: use this for every experiment
bun run login-link                 # prints the sign-in link
bun run typecheck                  # tsc (daemon, protocol), vue-tsc (ui), desktop
(cd packages/daemon && bun test)
(cd packages/ui && bunx vitest run)
bun run build:ui                   # UI changes only need this plus a page reload
bun run e2e:auth && bun run e2e:preview   # no agent needed; other e2e:* drive real agents
```

Daemon changes need a daemon restart; UI changes only need `build:ui` and a reload. Run `tsc` from the repository root.

## Architecture decisions to keep

- **Event log is the source of truth.** Everything a session does is an append-only event in the `events` table (ordered by `seq`: the table has no rowid). The UI folds events into state (`lib/transcript.ts`, `lib/sessionmeta.ts`, `lib/agentmap.ts`). Add an event type rather than ad-hoc state. A new event's `seq` is the last seq + 1, never the event count (a log with holes made new events collide with stored ones and vanish from the page).
- **The daemon is the authority.** Roles, permission modes, path confinement, and workspace scoping are enforced in the daemon, never only in the UI. `auto` and `bypassPermissions` modes are admin-only (`session_config` handler).
- **Data model:** repos registry → workspaces (named set of repos; sessions and tasks are scoped to one) → tasks → sessions with N mounts (one worktree + branch per repo), review comments, coordination (shared contract, messages between sessions), delivery (commit, push, PR, merge), accounts (hashed `mlm_` tokens, admin/member, cookie `maalem_token`).
- **Extensions:** the core knows no agent and no Preview tab by name. Agents are `AgentProvider`s contributed by extensions (`Session` resolves `agentId` through `Session.agentFor`); Android is a Preview tab contributed by an extension talking over the generic `ext` message / `/api/ext/<id>/<name>` routes. Claude Code is an extension like any other: keep Claude-specific code in `extensions/claude-code`. New features that are not core should be extensions. External extensions are opt-in via `config.json` and unsandboxed.
- **ACP specifics** (`@agentclientprotocol/sdk`, Claude adapter `@agentclientprotocol/claude-agent-acp`, now in `extensions/claude-code`): one adapter process per session; model/effort/mode come from `configOptions` + `session/set_config_option`; quota via the unstable `quota/status` request and notification (custom handlers use the 3-argument `onNotification`); prompt suggestions need the client capability `session.promptSuggestions`; subagents are ordinary tool calls (`Agent`/`Task`) whose children carry `_meta.claudeCode.parentToolUseId`.
- **Workspace belongs to the window** (VS Code model): `?w=<id>` in the URL, remembered in `sessionStorage`/`localStorage`. Several workspaces at once means several windows (Electron opens them).
- **Left bar:** collapsible (button or Ctrl/⌘ B, remembered in `lib/layout.ts`); hidden, a strip on the left edge slides it over the page on hover.
- **Sidebar order:** workspace selector, REPOSITORIES (VS Code-style explorer), SESSIONS, TASKS, then the team/user/logout footer pinned to the bottom. DÉPÔTS and SESSIONS fold; SESSIONS height is draggable; all of it is remembered in `localStorage` (`lib/layout.ts`).
- **UI conventions:** Claude Code-like transcript (compact, tool rows grouped, relative age under old answers), VS Code-extension-like compact composer, popup menus for mode/model/effort (`PopupSelect`, `PillSelect`), right-click menus through `lib/contextmenu.ts` + `ContextMenu.vue`. Never draw a second file tree next to an open file: the sidebar tree is the only tree.
- **Editor area:** tabs in groups, groups in horizontal/vertical splits (`lib/editorlayout.ts` pure functions + tests, `stores/editor.ts`, `EditorNode`/`EditorGroup`). Tabs are the three session views (Transcript with its composer, Review, Aperçu) and files (a repo checkout, read-only; the tab type also supports a session worktree file but nothing opens one yet). Session views always show the *selected* session; they are not bound to one. The layout is remembered per workspace. Other pages (team, task, workspace) still replace the whole area. There is no Code view: the sidebar tree is the only file explorer (it shows the repositories' checkouts, not session worktrees).
- **Android (Aperçu → Android, `extensions/android`):** `src/android.ts` drives the SDK's `adb` and `emulator` on the daemon's machine (headless, detached AVDs). The screen is polled as PNG from `GET /api/ext/android/screen` (about 1 frame per second: `screencap` itself takes ~1 s on the emulator); input goes through `adb shell input` with fractional coordinates and a whitelist for typed text, keys and URLs; APK installs are confined to the session's worktrees (real paths). Faster video would need `screenrecord` (H.264) decoded with WebCodecs.
- **Git (Aperçu → Git, `extensions/git`):** read-only `git` calls (`log --all`, `show`, `blame --line-porcelain`, `ls-tree`) on the registered repositories only (ids resolved through `ctx.repos()`, hashes validated, `--` before paths, no textconv/ext-diff/pager). The graph lanes are computed by `src/graph.ts` (tested); session branches (`maalem/*`) and remote-tracking branches show up because it logs all refs. It polls every 4 s while the tab is visible; it never fetches.
- **GitHub / GitLab (Aperçu tabs, `extensions/github|gitlab|forge`):** one `ForgeAdapter` per forge behind `createForgeExtension` (handlers, validation, roles) and one shared panel (`forge/src/ui/ForgePanel.vue`). GitHub goes through `gh api` (credentials stay in gh), GitLab through REST with `GITLAB_TOKEN` from the environment (never in config, never logged) and a host allow-list. Writes act with the machine's account: comments are signed with the user's name; merge/close are admin-only. Reads and writes (comment, inline, review comment, merge, close) ran against real GitHub through `e2e:forge-live` on a throwaway repository; *approve* was not run (GitHub refuses approving your own PR), and GitLab only ran against a fake server.
- **Settings (VS Code model):** typed registry in `packages/protocol/src/settings.ts` (`CORE_SETTINGS` + the `settings` an extension contributes, keys prefixed by its id). Three scopes, each setting declares which it accepts: `application` (the daemon, admins), `user` (each person, stored server-side), `workspace` (admins). Resolution: default < application < user < workspace (`resolveSetting`). The daemon validates every write (`validateSetting`) and stores them in the `settings` table; the UI gets everything in one `settings` message (user layer = the receiver's own). Page: `SettingsView.vue`, Ctrl/⌘ ,. To add a setting, declare it in the registry (never read raw values in the UI: use `store.setting(key)` / `api.setting(key)`).
- **Desktop updates:** `packages/desktop/src/updatecheck.ts` (pure, tested) decides from GitHub's releases API; `updater.ts` shows the dialogs and, where the installation can replace itself (Windows installer, Linux AppImage, signed macOS), lets electron-updater download and install. Unsigned macOS and `.deb` only get a notification that opens the release page. Releases must be published (not draft) and carry `latest*.yml` and `.blockmap` (the Release workflow uploads them). Settings: `update.autoCheck`, `update.prerelease` (application scope), read by the shell from `/api/settings/application`.
- **Preview panel:** previewed pages must not be same-origin with Maalem; the daemon's HTTP client is limited to loopback.
- **Races:** sessions started by one `create` with `racers` share `race_id`; `race_keep` is the only way a race ends (the others are removed like `close` with `remove`). A race is all or nothing at start.
- **Usage and budgets:** `foldUsage` (protocol, pure) is the only reader of usage; nothing is stored. Budgets are settings; `app.ts` (`budgetsOf`, `checkBudgets`, `Session.budgetBlock`) enforce them in the daemon. A new way to start a turn must go through `Session.prompt` so the block applies.
- **Agent confinement:** `confine.ts` wraps the agent launch (`Session.launch`) according to the workspace setting `agents.confinement`. Any new way to spawn an agent process must go through that path. Paths put in a Seatbelt profile are validated (`lit`); keep it that way. A provider declares the folders it writes to with `confinement.writable`.
- **Activity bar:** `ActivityBar.vue` + `lib/activity.ts` (order/hidden/active panel remembered in localStorage). The side panel (`SessionSidebar.vue`) shows the active view: sessions, explorer, tasks or an extension's `panel`; the app's own pages (usage, team, settings) are at the bottom of the bar. A new core view goes in `CORE_ITEMS` and in the panel's template. Workspace-level extension UI uses `activityItem`; `previewTab` is for session-level UI.
- **Recipes:** workspace-level named starting points (`recipes` table, admin-only writes). `create` resolves the recipe in `handlers/session.ts` (`applyRecipe` fills `{{input}}`); the request's own prompt/agent win over the recipe's; unattended modes (`UNATTENDED_MODES`) require an admin at use time, whoever wrote the recipe.
- **Reviewer agents:** a session with `reviewOf` only has the `review_comment` MCP tool; its comments are `proposed` (author `agent:<id>`) and are excluded from `review_send` until a human accepts them. The human stays the arbiter: never send an agent-written comment to the author without that step.
- **Audit:** `foldAudit` (protocol, pure) reads who did what from the event log; a human action that matters must be an event with `by` (use `Session.note`), never only a store write. Never add a delivery/approval path without one.
- **Checks:** commands defined per workspace by an admin (`workspace_checks`), run by `Session.runChecks` through `checks.ts` (`runCommand`: shell, process group killed on timeout, daemon credentials stripped from the environment, output tail only; **not sandboxed**, and it executes what the agent wrote). Results are events folded by `foldChecks` (latest per check and mount, stale once a turn ended after it started); `checksGate` decides the merge gate in `handlers/task.ts` (`checks.requireForMerge`), admin override needs a reason and is logged as `check_override`.
- **Approval rules:** per workspace, admin-only, in `approval_rules`; `decide` (protocol, pure, tested) is the only place that combines them: deny > ask > allow, no match = ask. `Session.askPermission` applies them and records `auto_approved` / `auto_denied` with the rule. Paths are compared lexically (no symlink resolution): do not widen what a rule can allow without fixing that.
- **Prompt queue:** a prompt typed while the agent works becomes a `prompt_queued` event (never a separate table); `foldPromptQueue` in `packages/protocol/src/queue.ts` is the single reducer for daemon (`Session.queued`) and UI (`store.queue`). `Session.submit` sends or queues, `drainQueue` runs on idle (`app.track`), before the coordinator's inbox. Only the author or an admin can cancel/move.
- **Attention inbox:** `lib/attention.ts` (pure, tested) folds session state into "what waits on the human": approval > error > pending handoff > unseen end of turn. Nothing is stored for it; "seen" is per browser (`maalem.seenAt`, `maalem.lastVisit` in localStorage). Notifications: user setting `ui.notifications`.
- **Pages are scoped by workspace:** a page says which one it shows in `hello` (again on every switch); `app.send` filters through `scope.ts` (`scopeMessage`), so events, diffs, comments, sessions, tasks, handoffs, contracts and delivery of other workspaces never reach it. No scope (scripts) = everything; `""` = workspace not known yet = nothing workspace-bound. A new server message about a session or task must be added to `scopeMessage`.
- **Daemon robustness (keep):** a socket error must never crash the process (`ws.on("error")`, `maxPayload` 8 MiB, process-level `unhandledRejection`/`uncaughtException` logging); HTTP 500s never echo internals; `handlers/index.ts` is typed `Handlers<ClientMessage["t"]>`, so a protocol message without a handler fails `bun run typecheck`. Static/HTTP helpers live in `http-utils.ts` (tested, including path traversal). The store refuses data from a newer schema (downgrade) and writes `maalem.db.before-v<N>` before migrating existing data.
- **Security reminders:** an agent is not confined to its worktree and inherits the user's Claude configuration. Tokens are stored hashed. Never log or print tokens, and never put them in URLs except the one-time `#token=` fragment sign-in link.

## Working rules

- **Never commit, push or publish unless the user explicitly asks.** After uncommitted work, offer to commit; do not do it. Commit messages: short imperative summary, then the why, and the `Co-Authored-By` trailer required by the session.
- **Tests never touch real data or real repositories.** Use a scratch `MAALEM_DATA` and throwaway git repositories. Never add the user's own repositories to their Maalem registry as a test. Never touch their Docker containers.
- Stop only processes you started (by pid or task id). The user's own daemon runs on port 4317 with data in `~/.maalem`.
- Keep changes focused and typed. Add or update tests with the behaviour (`packages/*/src/*.test.ts`, `scripts/*-e2e.ts`). Before handing work back: `bun run typecheck`, daemon `bun test`, UI `vitest`, `bun run build:ui`, and look at UI changes in a browser at the width they target.
- Be honest about what was not verified (for example: no real agent run, Electron not exercised, a feature unit-tested only).

## Known gaps (do not claim these work)

Prompt suggestions (Tab) are implemented but no real agent has produced one yet. The agent map is unit-tested only. Electron new-window handling is untested. Dragging a tab was only exercised with synthetic events, and tabs cannot be reordered inside a group. Packaging and the Release workflow ran (v0.1.2), but the installers were never launched on Windows or Linux and the in-app update flow has not run against a real release. Not built yet: extension-contributed commands/panels beyond Preview tabs, a registry, sandboxing, a real non-Claude LLM agent run end to end (a scripted ACP agent without a model does run: `e2e:acp-agent`), smooth Android video, creating AVDs, native webviews, a remote-safe preview proxy, message queueing while the agent works, SSO.
