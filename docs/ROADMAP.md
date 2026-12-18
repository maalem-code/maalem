# Roadmap

Where Maalem goes next, and how to decide what belongs. This is a plan, not a promise: each item says what it is for,
how it respects the principles, where it lives, and how we know it is done.

## The filter every feature goes through

Maalem is an IDE where the human **supervises coding agents instead of coding**. A feature is welcome when it passes
all of these:

1. **It helps a person decide, not type.** It shows evidence (diffs, test results, timelines, costs) or gives control
   (approve, refuse, queue, stop, compare). No code editor, no language server.
2. **The event log stays the source of truth.** New facts are new event types folded by the UI, not hidden state.
3. **The daemon is the authority.** Roles, confinement and limits are enforced server-side, never only in the UI.
4. **The core knows no agent and no tool by name.** Anything that is not about sessions, review, coordination,
   delivery, accounts or settings is an extension (`docs/EXTENSIONS.md`).
5. **Teams first.** Anything a person does is attributed to them; anything that changes shared behaviour is a
   setting at the right scope (`application`, `workspace`, `user`) and admin-gated when it affects others.
6. **Honest about what ran.** A feature is not "done" until it ran for real; the rest is listed in `CLAUDE.md` gaps.

## Phase 0: finish the foundations (before new features)

Small, unglamorous, and what lets the rest go fast.

| Item | Why | Done when |
| --- | --- | --- |
| ~~Scope the event stream by workspace~~ **done**: `scope.ts`, `e2e:scope` (session events are unit-tested; no real agent run) | Today every page receives every session's events, including other workspaces'. Wasteful and wrong for several teams on one daemon. | A page only receives sessions/tasks of the workspaces it opened (plus a cheap list for the selector); a test proves a page never gets another workspace's events. |
| Run the Windows and Linux installers once (checklist ready: `docs/INSTALLER-TESTS.md`; nobody has run it yet) | Packaging ran in CI only. | Launch both, confirm the daemon starts and the sign-in works; fix what breaks; list results in `docs/RELEASING.md`. |
| First real update test | The updater is unproven end to end. | Publish `v0.1.3`, update from `v0.1.2` on Windows or Linux AppImage; macOS shows the notice. |
| ~~Real non-Claude agent~~ **partly done**: `e2e:acp-agent` runs a scripted ACP agent (no model) through `acp-custom`; a real LLM agent (Gemini CLI, Codex…) still has to be tried | Only Claude has run for real; the ACP promise needs a second agent. | One other ACP agent completes a session end to end through `acp-custom`; documented in `docs/EXTENSIONS.md`. |
| ~~Real forge writes~~ **done on GitHub** (`e2e:forge-live`: comment, inline, review, merge, close ran on a throwaway repo; approving your own PR is refused by GitHub, so *approve* needs a second account; GitLab: `e2e:gitlab-live` is written but has not run, it needs a throwaway project and a token) | GitHub/GitLab writes are unit-tested with fakes only. | Comment, approve and merge exercised on a throwaway repository. |

## Phase 1: supervising many agents (the core promise)

The human's scarce resource is attention. These make ten sessions manageable.

1. ~~**Attention inbox.**~~ **Built** (see below). One list of what needs me: waiting for approval, turn finished, error, blocked by a handoff,
   review comments answered. Badges in the sidebar, optional desktop notifications (Electron) and a "since you left"
   digest. Core feature (it reads session state); notification channel is a setting (`user` scope).
   *Done when:* with five sessions running, the inbox shows exactly the ones waiting on me and clears as I act.
   *State:* "À traiter" section in the sidebar (`lib/attention.ts`, tested), tab title count, optional desktop notifications (user setting `ui.notifications`). Checked in a browser with three sessions (approval, finished turn, idle). Not built: the daemon-side digest across devices (what was seen is remembered per browser), notifications were not seen firing, handoff and error cases are unit-tested only.
2. ~~**Message queueing while the agent works.**~~ **Built** (see below). Type the next instruction while a turn runs; it is sent when the turn
   ends, can be reordered or cancelled, and shows who queued it. Core (session). New events: `prompt_queued`,
   `prompt_dequeued`.
   *Done when:* two queued prompts run in order, survive a daemon restart, and appear in the transcript.
   *State:* events `prompt_queued` / `prompt_dequeued` / `prompt_queue_moved`, folded by `foldPromptQueue` (protocol, tested); `Session.submit` / `drainQueue`; messages `prompt_cancel`, `prompt_move` (author or admin). `bun run e2e:acp-agent` checks order, cancel, move and restart with a scripted agent; checked in a browser too. Not done: queued prompts show in a strip above the composer, not inside the transcript; stopping a turn lets the next queued prompt start; a restarted daemon keeps the queue but waits for *Resume* or a new message.
3. ~~**Approval rules.**~~ **Built** (see below). "Always allow reading inside the worktree", "always ask before network or deletes", per
   workspace. Rules are explicit, listed, attributable, and never apply to `bypassPermissions` shortcuts that are
   already admin-only. Daemon-enforced; rules live in the `workspace` settings scope.
   *Done when:* a rule removes a repeated prompt, and the transcript shows which rule answered.
   *State:* rules per workspace (table `approval_rules`, messages `rule_add` / `rule_delete`, admin only), engine `decide` in `packages/protocol/src/rules.ts` (deny > ask > allow, no match = ask, a rule never invents an answer), events `auto_approved` / `auto_denied` carry the rule and show in the transcript; managed in the workspace page. Differences from the plan: rules live in their own table, not in the settings scopes (a list of rules is not a scalar setting). Limits: matching is on the paths the agent names, resolved lexically (a symlink inside the worktree pointing outside would pass); an agent that reports no path or a wrong `kind` falls back to the human; only tried with the scripted agent and in a browser, not with Claude.
4. ~~**Evidence before delivery: checks.**~~ **Built** (see below). A workspace declares commands (tests, typecheck, lint). Maalem runs them in
   the session's worktree on demand or at turn end and shows results in Review next to the diff; delivery can require
   them green (admin setting). The human still never edits: they read results and decide. Core runner, commands
   configured per workspace; sandboxed like any preview process.
   *Done when:* a failing check blocks "merge" unless an admin overrides, and the override is logged.
   *State:* checks per workspace (table `workspace_checks`, admin-only), run on demand (`check_run`) or at turn end (workspace setting `checks.runOnTurnEnd`); events `check_started` / `check_finished` / `check_override`; `foldChecks` + `checksGate` (protocol, tested); `checks.requireForMerge` makes `delivery_merge` refuse unless every check passed on the current code (a turn since = stale); an admin passes `override` with a reason, logged in the session. UI: panel at the top of Review, definitions in the workspace page, override field in the delivery panel. `e2e:acp-agent` covers run, refusal, member refused, admin override and the merge. Not done: PR creation is not gated (only the local merge); the delivery panel's gate message and override field were not looked at in a browser; the green path (no override) is covered by unit tests only; commands are not sandboxed.
5. ~~**Audit timeline.**~~ **Built** (see below). Who prompted, approved, refused, commented, merged, in order, per session and per task,
   exportable (Markdown). The data already exists in the event log; this is a view plus an export, and the source of a
   generated PR description.
   *Done when:* a task's PR body is produced from the timeline and matches what happened.
   *State:* `foldAudit` / `auditMarkdown` / `buildPrBody` in `packages/protocol/src/audit.ts` (pure, tested). New attributed events: `permission_resolved.by`, `prompt_dequeued.by`, `review_comment`, `review_comment_deleted`, `delivery` (commit, push, pr, merge), `handoff_decided`. UI: *Historique* in the session header and the task page (copy or export `.md`), and *Remplir depuis l'historique* in the pull request form of the delivery panel. Limits: logs written before this change have approvals without an author (shown as « Maalem »); the PR body is for one session at a time, not a whole task; the sentences follow the interface language; the e2e covers the timeline and the body, the UI was looked at for the session timeline only (not the task view or the PR button).

## Phase 2: getting better results from agents

6. ~~**Race and compare.**~~ **Built** (see below). Start the same prompt on two sessions (two agents, or two models), each in its own worktree,
   and review the diffs side by side; keep one, discard the other. Uses what already exists (worktrees, agent choice).
   *Done when:* one action starts both, a side-by-side Review shows both diffs, and "keep" deletes the other session.
   *State:* `create` takes `racers` (2 to 4 × agent + optional model, prompt required, all or nothing); sessions share `race_id` (schema v12, `SessionSummary.raceId`); `race_keep` removes the others and their worktrees (starter or admin) and logs `race_kept`. UI: « Course » checkbox in the new-session form, a *Course* button in the session header opening `RaceView` (one column per racer: state, +/-, diff, *Garder*). `e2e:acp-agent` covers start, same prompt, refusal without prompt, keep, audit. Limits: the model is set by id through the agent's `model` config option (not checked against what the agent offers: a wrong id is logged as an error event and the racer runs on its default); the comparison shows plain diffs (no syntax colours, no comments: open the session for Review); no cost/time comparison yet; the UI was looked at with the scripted agent only.
7. ~~**Reviewer session.**~~ **Built** (see below). A second agent reads the first one's diff and writes review comments the human then
   triages (accept, dismiss, send back). The human stays the arbiter; comments are marked as coming from an agent.
   *Done when:* agent-written comments appear in the normal review flow with a distinct author.
   *State:* `review_start` creates a session (`reviewOf`, schema v13) on the same repositories, whose first prompt is the diff of the reviewed session (cut at 120 KB) plus rules; its only MCP tool is `review_comment` (the coordinator refuses every other tool to it, and the tool to everyone else), which stores a comment on the reviewed session with status `proposed` and author `agent:<session>`, only on files of the diff, at most 15. `proposed` comments are never sent to the author agent: a person accepts (`open`, then the normal *envoyer la revue*) or dismisses (`resolved`). Audit: `review_requested`, and proposed comments are attributed to the agent. UI: *Faire relire par un agent* in Review (agent picker), violet proposed comments with Accepter / Écarter / Tout accepter. Verified with the scripted agent in `e2e:acp-agent` (including refusal outside the diff and acceptance reaching the author) and once with real Claude as reviewer in the browser (two sensible comments on a deliberately weak file; nothing to say on a trivial one). Limits: the reviewer gets a diff, not the author's worktree, so it reads the base repository only; nothing stops it from editing its own worktree (it is told not to; it cannot reach the reviewed one); one reviewer comment per line can duplicate across runs; no "review again after changes" flow yet.
8. ~~**Recipes.**~~ **Built** (see below). Shared, named starting points: agent, mode, model, first prompt, task template ("add an endpoint with
   tests"). Stored per workspace, shown in the new-session form. Setting-style scope rules apply.
   *Done when:* a recipe creates a configured session in one click and is visible to the whole workspace.
   *State:* `Recipe` and `applyRecipe` in `packages/protocol/src/recipes.ts` (tested); table `recipes` (schema v14), admin-only `recipe_add` / `recipe_delete`, server message `recipes` scoped by workspace; `create` takes `recipeId` + `input`. A recipe sets agent, model, mode, first prompt and a task to open; `{{input}}` in the prompt or task title is filled from what the person types (input given to a recipe without a placeholder is appended). A prompt typed in the form overrides the recipe's. Modes that stop asking (`bypassPermissions`, `auto`) in a recipe only run for admins. UI: *Recettes* section in the workspace page, *Recette* picker in the new-session form. `e2e:acp-agent` covers add, duplicate name, missing input, unknown recipe, session + task created with the prompt filled, deletion keeps sessions. Limits: model and mode are applied by id through the agent's config options and are not validated against what the agent offers (a wrong one is logged as an error event, the session runs on its defaults; the e2e does not cover them because the scripted agent has no options); a recipe cannot be edited (delete and add again); no per-user recipes and no repository choice in a recipe; the picker in the cramped sidebar form was checked at one width only.
9. ~~**Cost and quota view.**~~ **Built** (see below). Usage per session, task, person and week, with budgets that warn (or stop) before a
   limit. Builds on the existing quota events. Budgets are admin-set.
   *Done when:* a session stops with a clear message when its budget is reached.
   *State:* `foldUsage` / `groupUsage` / `budgetState` in `packages/protocol/src/usage.ts` (pure, tested): per-turn tokens from `turn_end`, cost from the agent's running `usage_update` turned into increases, attributed to whoever sent the prompt; grouped by session, task, person or week (Monday 00:00 UTC). Nothing is stored. Settings (application or workspace, admins): `budget.session.cost`, `budget.weekly.cost` (whole workspace), `budget.warnAt` (%), `budget.mode` (`stop` or `warn`). The daemon checks at each turn end and cost report: one `budget_warning` and one `budget_reached` event per budget and level, a running turn is cancelled when a `stop` budget is reached, and `Session.prompt` refuses with « Budget atteint … » until the budget is raised (queued prompts wait). UI: *Usage et coûts* (gauge in the sidebar footer) with budget bars and the four groupings, notes in the transcript, entries in the audit timeline. `e2e:acp-agent` covers warn, reach, refusal, raising, warn mode and the totals (the scripted agent bills 0.40 per turn). Limits: only what the agent reports counts (an agent without cost shows tokens only, so no cost budget applies to it); the money is whatever currency the agent reports, with no conversion; no per-person budget and no token budget yet; a rare empty diff of new files, found while testing (concurrent `git add -N` and `git status` fighting over the index lock), is fixed in `git.ts` (diffs run one at a time per worktree, read-only commands take no optional lock); the cancel of a running turn at the limit was not exercised; the quota pools of the account (the existing quota display) are separate and unchanged; real Claude cost reporting was seen in the view (reviewer sessions) but no budget was tried against a real run.

## Phase 3: the environment around the agents

10. ~~**Agent confinement.**~~ **Built** (macOS; see state below). Today an agent is not confined to its worktree. Run agents with a restricted file/network
    scope where the OS allows (macOS sandbox profile, Linux namespaces/bubblewrap), configurable per workspace, with
    a visible "this agent can reach X" summary. Biggest security gain; cross-platform effort, so it starts as an
    opt-in extension point on `AgentProvider`.
    *State:* `packages/daemon/src/confine.ts`. Setting `agents.confinement` (`off` default, `files`; application or workspace, admins) wraps the agent process at each start. Confined: it writes only in the session's worktrees, the `.git` of their repos, the temp/cache folders and the folders its provider declares (`AgentProvider.confinement.writable`; Claude Code: `~/.claude`, `~/.claude.json*`); it cannot read `~/.ssh`, `~/.aws`, `~/.gnupg`, `~/.kube`, `~/.config/gh`, tokens files, browser profiles, Maalem's data folder, nor the other sessions' worktrees; every process it starts inherits this. The network stays open (an agent needs its API). The session records a `confinement` event and the header shows « confiné » with the full list. If the machine has no engine the session refuses to start instead of running unprotected. Engines: macOS Seatbelt (`sandbox-exec`) built and tested (`e2e:confinement` with the scripted agent: write inside ok, outside denied, child shell denied, secrets and data dir unreadable, other worktree unreadable, control run unconfined; unit tests; a real Claude run created its file and was refused `touch ~/…`). Linux bubblewrap: arguments built and unit-tested but never run on Linux. Windows: no engine, refuses. Limits: reading the rest of the disk is allowed (only the secret list is denied, not a read allow-list); no network rules; `sandbox-exec` is deprecated by Apple but still works; the home folder is writable only where listed, so a tool that needs another cache folder fails with « Operation not permitted » (add it to the provider's list); not re-checked against every Claude tool (MCP servers the agent spawns are confined too and might need extra paths).
11. **Remote daemon, done properly.** Reach a daemon on another machine safely: TLS guidance, SSO (OIDC) in place of
    pasted tokens, per-user rate limits, and a desktop "connect to server" screen. This is the VS Code-remote story and
    what makes the team promise real.
12. **Extension contributions beyond Preview tabs.** Commands (palette), sidebar panels, status items, and settings
    already exist; add the missing contribution points and a minimal registry (a signed index file on GitHub). Extensions
    stay opt-in and unsandboxed until a permission model exists (see 10).
13. **More Preview tabs as extensions.** Database inspector (read-only), log viewer, OpenAPI client already in core,
    browser preview of the running app, CI status. Each is an extension; none touches the core.
14. **Smooth Android video** (`screenrecord` + WebCodecs) and AVD creation, if the Android tab proves useful.

## Not on the roadmap, on purpose

- A text editor, a terminal for the user, language servers, refactoring tools: the human does not code here.
- Agents that merge or deploy by themselves: delivery steps stay human decisions (admin for merge).
- Telemetry. Maalem is open source and local-first; nothing phones home except the update check against GitHub.

## Suggested order

Phase 0 (a week) -> inbox + queueing + approval rules (the daily pain with many sessions) -> checks and audit
timeline (trust in what ships) -> race/compare and reviewer session (quality) -> confinement and remote (scale).
Recipes and cost view slot in whenever a team asks for them.
