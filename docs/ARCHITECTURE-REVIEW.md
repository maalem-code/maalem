# Architecture review (DDD lens)

Date: 2026-12-18. Read-only review of the daemon, the UI store, the protocol and the extension boundary. Findings marked **verified** were re-read in the code by the maintainer's assistant; the others come from the reviewers' reading and should be checked before acting on them. Files not read by the reviewers: `confine.ts`, `git.ts`, `preview.ts`, `browse.ts`, `search.ts`, `agentcheck.ts`, `clone.ts`, `digest.ts`, `review.ts`, most components, most e2e scripts.

## The picture

The strengths are real: pure, tested folds over the event log (`foldAudit`, `foldUsage`, `foldChecks`, `foldPromptQueue`, `decide`), a typed handler table (every client message has exactly one handler), a clean `Team` service, extensions behind a small API. The weaknesses are the usual ones of a fast-growing codebase: a few god objects (`Session`, `Store`, `App`, the UI store), domain rules living in handlers and in the composition root, and a published language (events, protocol) that is less typed than the code around it.

Implicit bounded contexts: Agent runtime/Sessions, Workspaces & repos, Tasks, Review, Coordination, Delivery, Checks, Approvals/Rules, Usage/Budgets, Identity/Team, Settings, Links/History, Extensions. They exist as folders of functions, not as modules with boundaries.

## Findings, in the order to act on them

### 1. Authorization gaps on delivery, tasks, contracts and handoffs (high, S) — verified in part
`handlers/task.ts` has one role check (merge without green checks). `task_update`, `task_delete`, `task_order`, `contract_save`, `handoff_decide`, `delivery_commit/push/pr/merge` and `session_task` check no role or ownership: any member can merge into the source repository when the checks pass or are not required, while the forge extension makes merge admin-only. Workspace scope is a filter for display, not access control (`scope.ts`, `main.ts`: a page declares its own scope, and any session id resolves for writes). `task_update` validates repos against all repos, not the workspace's.
*Do:* one `policy/can.ts` (extend `auth.ts`'s `can`: `deliver`, `editTask`, `decideHandoff`, …) and one guard in `main.ts` before dispatch that checks the target session/task belongs to a workspace the user may act in. Decide and document who may approve a permission and merge locally. Add tests.

### 2. Gaps in the audit and the event log (high, S/M) — verified in part
- `comment_status` (a human accepting an agent-proposed comment) emits no event (`handlers/review.ts:25`): the "human arbiter" step the project promises to audit.
- Delivery and handoff audit notes are written by handlers after the side effect, so another path or a crash loses them.
- `Session.emit` catches persistence errors and carries on (`session.ts:240-252`): the event is broadcast but not stored, for a log that is the source of truth.
*Do:* move audit notes into the services that perform the action; emit `review_comment_accepted/resolved` with `by`; make a failed insert fail the operation (or surface it loudly).

### 3. Extensions are not scoped by workspace and bypass delivery rules (high, M)
`ExtRequest` carries the user but no workspace; `ctx.sessionDirs(id)` and `ctx.repos()` return any workspace's data; the `ext` handler does no scoping (`handlers/team.ts`). Forge merge/close is a delivery path with no audit event and no checks gate, contradicting the rule in `CLAUDE.md`. Role checks are re-implemented per extension, with French error strings.
*Do:* give `ExtRequest` the page's workspace; make `ctx.*` take the request and filter; add `req.can(capability)` and `ctx.audit(req, kind, data)` to the extension API and require it for writes.

### 4. Scope filter fails open (high, S) — verified
`scope.ts` ends with `default: return msg`: a new session-bound server message leaks to other workspaces until someone adds it. Handlers are an exhaustive typed table; scope should be too.
*Do:* declare, next to each server message, how it is scoped (`session | task | workspace | global`) and make the switch exhaustive.

### 5. No protocol version, server messages not validated (high, M)
`hello` carries no version; the only compatibility mechanism is the UI-build self-reload, which waits while the person is typing, leaving a stale page talking to a newer daemon. Server messages are `JSON.parse(...) as ServerMessage`.
*Do:* `PROTOCOL_VERSION` in `hello`, `incompatible` reply and a banner/forced reload; zod validation of server messages in dev and tests.

### 6. Concurrency: two ways to start a turn at once (high, M)
`Session.prompt` checks the state, then `await this.resume()`, and only then sets `working`. Callers: the human submit, `Coordinator.deliver`, `review_send`, `link_context`. Two can both pass the check. Delivery has the same time-of-check/time-of-use shape: nothing stops a turn starting between the checks gate and the merge.
*Do:* set a "starting turn" flag synchronously before the first `await`, or serialise turn starts per session; add a per-session delivery lock.

### 7. `Session` is a god object on static service-locator hooks (medium, L)
About fifteen responsibilities (persistence, worktrees, process spawn and confinement, ACP, permission policy, state machine, queue, titles, config, checks, file browsing/search, diff, quota, recovery) and eight mutable static hooks (`mcpServersFor`, `agentFor`, `budgetBlock`, `rulesFor`, …). No `session.test.ts`.
*Status:* partly done. Static hooks replaced by an injected `SessionServices`; `session.test.ts` added (real sessions on the scripted agent); spawn + confinement (`agent-process.ts`), the permission decision (`permission-policy.ts`, pure) and worktree browsing/paths (`worktree-files.ts`) extracted. Still in `Session`: the ACP wiring, the state machine, the queue and the checks runner; the `AgentLink` port (`agent-link.ts`: the ACP requests a session makes, `ClientSide` for what the agent may ask, `AgentLauncher` in `SessionServices.launchAgent`; `launchProcess` is the real one and still the only way to spawn an agent) now separates the session from the process and the ACP connection, and `session-memory.test.ts` runs the state machine (turns, failure, unexpected exit, suspend/resume/load/context lost, queue, cancel, fs scope, options) against an in-memory agent. The decisions of the state machine and the queue (a turn is running, busy for the queue, what to do with a typed prompt, when the queue drains, resumable, options locked) are pure functions in `session-rules.ts` (tested); `Session` still owns the state, the emission of events and the agent calls.
*Do:* an `AgentConnection` port (spawn, confine, ACP) so the state machine and permission policy can be tested with a fake agent; move browsing/search/diff to a worktree-files module and checks to a runner; inject policies through the constructor.

### 8. Policies and use cases live in `app.ts` and the handlers (medium, M)
Budgets, checks-on-turn-end, the reviewer-comment policy and `workspaceFor`'s silent workspace creation sit in the composition root; `create` (85 lines: repo resolution, recipe, race with compensation), `delivery_merge`, `review_start`, link rules and per-workspace limits sit in handlers.
*Status:* partly done. `BudgetService` (`budgets.ts`) and the `StartSessions` use case (`start-sessions.ts`: `planStart`, `startSessions`, `kickOff`) are extracted and tested. `ChecksPolicy` (checks on turn end, merge gate for Delivery and forge) and the audited merge (`delivery-steps.ts`) are extracted too. Not done: `ReviewService` (reviewer-comment policy, `review_start`), `WorkspaceService` (`workspaceFor`'s silent creation), `KeepRace`, commit/push/PR as use cases, link rules, `app.track`'s reactions are now decided by a pure `reactionsTo` (`reactions.ts`) and executed by an exhaustive switch; the in-process bus now exists (`bus.ts`: `Bus`, `projector` = what pages are told, `reactor` = what the daemon does because of an event; `app.track` only publishes). It is the daemon's own bus: the store and the sessions still write directly, and the pages' replay is not a subscriber.
*Do:* services (`BudgetService`, `ChecksPolicy`, `ReviewService`, `WorkspaceService`) and use cases (`StartSessions`, `KeepRace`, `MergeDelivery`, `StartReview`); handlers only parse, authorise, call one use case, reply.
*Status update:* `WorkspaceService` (`workspaces.ts`, 7 tests) now owns the workspace rules and the silent creation of a workspace for legacy callers; handlers and `app.ts` call it. `keepRace` (`keep-race.ts`, 4 tests) is the race-ending use case: permission for every loser first, the choice recorded on the winner, then the removals. `ReviewService` (`review-service.ts`, 11 tests) owns the review rules (comments, deletion rights, sending only open comments and marking them sent once the agent accepted the prompt, asking an agent to review); handlers are one-liners. `deliverOwn` (`delivery-steps.ts`) is the audited commit/push/PR step (author or admin, failures recorded, refusals not), next to `mergeBranch`. `e2e:review` and `e2e:multirepo` (real agent) failed because they expected a session to be `suspended` after a restart while the daemon now resumes it on its own (`sessions.resumeOnStart`) and counted the earlier turn as the new one; both wait for the session to settle and count turns from a baseline, and pass again.

### 9. Persistence: one 800-line `Store`, missing transactions and keys (medium, M) — partly verified
Migrations, sessions, events, comments, tasks, handoffs, deliveries, repos, workspaces, settings, rules, checks, recipes, links and users in one class. `deleteWorkspace` (6 deletes), `deleteSession` and session + mounts creation run without a transaction (a failed mount insert leaks worktrees). No foreign keys from sessions/tasks/rules/checks/recipes/links to workspaces.
*Status:* done. Transactions and workspace foreign keys landed with schema v17; `Store` is now split by aggregate (`store/*.ts`, one repository per aggregate reached as `store.sessions`, `store.users`, …) with the migrations in `store/migrations.ts`. A repository still reaches across aggregates where the data requires it (`deleteSession`, `deleteWorkspace`), and the `Store` is not an interface a second engine could implement.
*Do:* a `Db` with `tx()`, `migrations.ts` extracted verbatim, repositories per aggregate behind the existing `Store` facade, transactions first.

### 10. State duplicated between the log and mutable tables (medium, M)
`sessions.state/title/mode` are written to the row and emitted as events non-atomically; restore reads the row. Deliveries and handoffs are tables with separately written audit events.
*Status:* partly done for sessions. State, title, mode and agent session id are written with their event in one transaction (`Session.emit(kind, data, row)`), titles became events (`titled`), and `restore` repairs a row that disagrees with the log (`foldSessionFacts`, `repairRow`; a dry run on a copy of the real database found nothing to repair). Deliveries and handoffs are still tables, but each state change and its audit entry now land in one transaction (`recorded`'s `atomic` for push, pull request and merge; the `audit` callback of `Coordinator.decide`), so a crash cannot leave one without the other. The session list the pages get is built from the in-memory sessions (`Session.summary()`), which are folded from the log at start; the row is only read at start (`restore`) and by the history page, to map an external session id to the Maalem session that adopted it (`acp_session_id`), so nothing else depends on it.
*Do:* treat the row as a projection written in the same transaction as the event, or rebuild from the log.

### 11. The event log is untyped (medium, L)
`SessionEvent = { kind: string; data: unknown }`: about 43 kinds compared by string and 14 `data as …` casts. Domain events and UI notifications are the same objects; `app.track` does broadcast, domain reactions and read-model refresh in one callback; other aggregates have no events at all, so each handler must remember its `push*`.
*Do:* `protocol/src/events.ts` as a discriminated union; a typed in-process event bus with a `UiProjector` that owns `push*` and scoping.

### 12. The UI store is a god store that drives navigation (medium, L)
`stores/maalem.ts` (654 lines) holds about twelve contexts, writes `view`/`mobileDetail` from domain handlers, starts timers at construction, and has four request/response patterns (clone keyed by URL, an unbounded `apiResponses`). Components write `store.view` directly in 16 places.
*Status:* started. The socket (send, reconnect, dead-socket detection) and the build/protocol check left the store (`lib/connection.ts`, `lib/buildcheck.ts`, 13 tests). The event log with its replay cursors (`lib/sessionlog.ts`) and the "seen" state (`lib/seen.ts`) are out too (10 more tests). The correlated `rpc()` (`lib/rpc.ts`, 8 tests: it replaced three hand-written waiter maps and the API-response watcher, and fixed a late timer of an old clone request cancelling a newer one for the same URL) and the notification decision (`lib/notifier.ts`, 6 tests) are out as well. Seven domains are now slices the store composes (`stores/slices/`: `settings`, `governance` = approval rules, checks, recipes and links, `browse` = previews, containers, API specs and read-only file browsing, `review` = the selected session's comments, `tasks` = tasks, handoffs, contracts and delivery, `workspaces` = workspaces and the repository registry, `relay` = the hosted-service page state (daemon list, the choice kept across reloads, the daemon's own link); the last four with tests), each a factory taking `send` and what it reads; the store went from ~625 to ~565 lines. Sessions, the login flow and the socket wiring (`connect`, `chooseDaemon`) are still inline (they are tied to the socket and the message switch), so this is a start, not the end.
*Do:* split into transport, auth, workspace, sessions, review, tasks, governance, settings, attention, files, preview and navigation stores; one `rpc()` helper correlated by generated id; no domain handler writes navigation.

### 13. Rules duplicated between UI, daemon and protocol (medium, S)
Unattended modes (`UNATTENDED_MODES` exists but the daemon and UI re-hardcode them), the setting-resolution order (`SettingsView`), the override length, the admin predicate, the default agent `"claude-code"` in eight places.
*Status:* partly done. The agent-id schema (`agentId`) and `DEFAULT_AGENT` live in `protocol/src/ids.ts` (the six regexes of the protocol, the daemon's extension loader, the session default and the settings default use them), and `isUnattendedMode` / `canUseMode` in `recipes.ts` replace the hard-coded `auto` / `bypassPermissions` lists in the daemon and in `SessionOptions.vue`. Not done: `acp-custom` keeps its own copy of the regex (extensions do not depend on the protocol package), the setting-resolution order now lives in the protocol (`SETTING_PRECEDENCE`, `settingShownIn`, tested; `SettingsView` had the user and application layers swapped on the workspace tab), and the override length and the admin predicate are now one definition in the protocol (`OVERRIDE_REASON_MIN/MAX`, `isAdminRole`; the schema, the daemon's `can.*` and the page's `isAdmin` and merge form use them).
*Do:* one capability table and `canUseMode` in the protocol; `resolveSetting(..., {upTo})`.

### 14. The core names Claude (medium, M)
`session.ts` defaults the agent to `claude-code`; `coordination.ts` and `digest.ts` read `_meta.claudeCode`; `ClaudeSessions.vue` is a core page for one agent's history.
*Status:* partly done. The hard-coded defaults moved (see 13), and no core code reads `_meta.claudeCode` any more: `AgentProvider.toolMeta` (implemented by the Claude Code extension) reads it, `Session` records the neutral `toolName` / `parentToolCallId` on `update` events, and `coordination.isOwnTool`, `digest.ts` and the transcript read those (`toolMetaOf` in the protocol, which still understands the old convention for logs recorded before). The history page is generic now (`AgentHistory.vue`, any agent whose provider exposes `history`, flagged `hasHistory` in `AgentSummary`; an agent picker appears with two or more).
*Do:* default only from `sessions.defaultAgent`; provider API for the parent-tool-call convention; a generic history page over every agent that has `history`.

### 15. Smaller items (low)
Hot paths: `scope.ts`'s `taskWorkspace` runs `listTasks()` per message per client, `syncPage` is O(tasks²), `settingSchema()` is rebuilt per event, `getHandoff` is a find over a capped list. French text inside daemon code (`session.ts`, `handlers/session.ts`, `task.ts`, `review.ts`, `app.ts`, `forge/daemon.ts`): domain errors should carry codes. `lastSeq` is an event count. Protocol hygiene: one 582-line `index.ts`, agent-id regex repeated five times, optional fields kept after migrations, misplaced doc comments, inconsistent ids and list names. Dead store code (`currentFile`, `openFile`, `openPath`, `defaultRepo`), duplicate `ExtensionInfo`, `s!` in `main.ts`. Untyped e2e scripts (131 `any`), no unit test for `buildTranscript` or the store's replay logic.
*Status:* `lastSeq` is now the last seq (it was an event count), and the dead store members (`defaultRepo`, `openFile`, `currentFile`) are gone. The hot paths are fixed: `taskWorkspace` is one indexed lookup (`tasks.workspaceOf`, which also removes `syncPage`'s quadratic cost), `settingSchema()` is cached until an extension loads, `getHandoff` reads one row (and now also finds decided handoffs older than the list's cap). The French error messages of the daemon (agent confinement, budget block, queue permissions) are English; the review session's title prefix `Relecture :` and the default workspace name `Espace par défaut` stay French because they are stored data shown to people. The protocol's `index.ts` is split (`types.ts`, `client.ts`, `server.ts`; `index.ts` only re-exports) and the duplicate `ExtensionInfo` no longer exists. Error codes exist (`errors.ts`: `MaalemError`, `forbidden` / `notFound` / `conflict` / `limit` / `invalid`; the `error` server message carries an optional `code`, the UI shows refusals and caps as warnings); the handlers' admin-only, unknown-thing, too-many and already-exists refusals use them, other errors stay plain. `buildTranscript` has tests. The two biggest e2e scripts (`acp-agent`, `auth`) use a typed `scripts/lib/wire.ts` (`Wire`: the page's state folded from `ServerMessage`) instead of `any`; `preview-e2e` now extends `Wire` too (and was repaired: it looked for the agent's options in a live event that the log now carries in `session_created`, so it timed out); `coordination`, `delivery` and `multirepo` extend `Wire` too (it also folds files, file contents, per-mount diffs, contracts and delivery, and exports `need` to narrow a lookup); they ran against the real agent and pass. `resume`, `review` and `confinement` use it too (all pass with the real agent or the scripted one). `history`, `peers` and `suggest` sit on `Wire` too, and `auth`, `acp-agent` and `turn` lost their `any`. What still carries `any` is the werift shim of `relay-e2e` and the two live forge scripts, which read JSON from GitHub and GitLab.

## Target layout

```
packages/daemon/src/
  main.ts                 network only
  app.ts                  composition root: wiring only
  transport/              ws, http, mcp, scope, slim, projector, handlers/*
  policy/can.ts           every authorisation predicate
  shared/                 events (bus), clock, ids, errors
  sessions/               aggregate (state machine, queue, permission policy), agent-runtime port + ACP adapter, worktree-files, use-cases
  workspaces/  tasks/  coordination/  review/  delivery/  checks/  budgets/  identity/  settings/  extensions/
  persistence/            db (tx), migrations, repositories per aggregate

packages/protocol/src/    version, common (ids), capabilities, events, contexts/*, client, server, folds/*
packages/ui/src/          transport/, stores per context, domain/ (the current pure lib folds)
```

## Migration order (each step passes typecheck and tests on its own)

1. Authorization guard and audit gaps (findings 1, 2, 4): small, high value, tests first.
2. Per-session turn serialisation and the delivery lock (6), behind a minimal `AgentConnection` seam.
3. Persistence groundwork: `Db.tx()`, migrations extracted, transactions around multi-statement writes (9).
4. Extension scoping, audit API and capabilities (3).
5. Protocol version and server-message validation (5).
6. Constructor-injected ports instead of `Session` static hooks (7), then policies out of `app.ts` (8).
7. Typed event union and event bus with a UI projector (11); use cases out of the handlers (8).
8. Split `Session` and the UI store (7, 12) once the seams above exist.
9. Row-as-projection (10), caches (15), error codes instead of French text (15), `claude-code` out of the core (14).
