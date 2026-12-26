// Client -> server messages, validated at runtime (zod).
import { z } from "zod";
import { agentId, externalId, OVERRIDE_REASON_MAX, OVERRIDE_REASON_MIN } from "./ids.js";
import { LINK_KINDS } from "./history.js";
import { TOOL_KINDS } from "./rules.js";
import { SESSION_STATES } from "./types.js";

const sessionId = z.string().min(1);
const webId = z.string().regex(/^[\w-]{1,80}$/);
const linkEnd = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("maalem"), id: sessionId }),
  z.object({ kind: z.literal("external"), agent: agentId, id: externalId }),
]);

/** What a text search asks for (as in VS Code's search view). `include`/`exclude`: comma-separated globs, relative to the repository. */
const searchOptions = {
  id: z.string().min(1).max(100),
  query: z.string().min(1).max(500),
  regex: z.boolean().default(false),
  caseSensitive: z.boolean().default(false),
  wholeWord: z.boolean().default(false),
  include: z.string().max(500).default(""),
  exclude: z.string().max(500).default(""),
};
export const ClientMessage = z.discriminatedUnion("t", [
  /** On (re)connect and when the page switches workspace: scope the page to `workspaceId` (absent = everything) and replay every event after the given per-session cursor. */
  z.object({ t: z.literal("hello"), protocol: z.number().int().optional(), workspaceId: z.string().max(100).optional(), cursors: z.record(z.string(), z.number()).default({}), /** The session on screen: replayed first. */ focus: z.string().max(100).optional(), /** Leave the older conversation of a first load out (`log_earlier` gets it). */ recent: z.boolean().optional() }),
  /**
   * New session. `repoIds` = registered repositories to mount (one worktree each); `repo` = a path, registered on the fly
   * (convenience / single repo). `taskId` attaches the session to a task.
   */
  z.object({
    t: z.literal("create"),
    /** Repeated in the `created` answer, so the page knows which session it asked for (or that there is none). */
    ref: z.string().min(1).max(100).optional(),
    /** The workspace the session belongs to; without `repoIds` it mounts every repository of the workspace. */
    workspaceId: z.string().optional(),
    repo: z.string().optional(),
    repoIds: z.array(z.string()).max(20).optional(),
    taskId: z.string().optional(),
    prompt: z.string().optional(),
    /** Which agent runs the session (an id offered by an extension); default: Claude Code. */
    agent: agentId.optional(),
    /** A race: the same `prompt` runs on each racer (its own session and worktrees). Replaces `agent`; needs 2 to 4 racers and a prompt. */
    /** Start from a recipe of the workspace: its agent, model, mode, prompt and task apply (`input` fills its {{input}}). `agent` and `prompt` given here win. */
    recipeId: z.string().min(1).max(100).optional(),
    /** Adopt a session the agent kept outside Maalem (admin only; one agent, no race): its context is restored in the new session. */
    adopt: externalId.optional(),
    /**
     * Only with `adopt`: also copy what the checkouts that session used have not committed (they are only read). The new session then starts at
     * their commit, instead of the branch the session was on. Refused when a merge, a rebase or the like is unfinished there, or when the disk
     * would be full. A repository it did not use, or whose folder is gone, starts clean; when nothing came along, the session's log says so.
     */
    carry: z.boolean().optional(),
    input: z.string().max(5000).optional(),
    racers: z.array(z.object({ agent: agentId, model: z.string().max(200).optional() })).min(2).max(4).optional(),
  }),
  /** Start a reviewer session: another agent reads this session's diff and proposes review comments (status `proposed`) for a human to triage. */
  z.object({ t: z.literal("review_start"), session: sessionId, agent: agentId.optional(), model: z.string().max(200).optional() }),
  /** End a race: keep this session, remove the other racers' sessions and worktrees (whoever started them, or an admin). */
  z.object({ t: z.literal("race_keep"), session: sessionId }),
  /** Set (or, with `value: null`, reset) a setting. `workspaceId` for the workspace scope. User: anyone, for themselves; application and workspace: admins. */
  z.object({ t: z.literal("setting_set"), scope: z.enum(["application", "user", "workspace"]), key: z.string().min(1).max(100), value: z.union([z.boolean(), z.number(), z.string(), z.null()]), workspaceId: z.string().max(100).optional() }),
  /** Workspaces: a named set of repositories; sessions and tasks live inside one. Managed by admins. */
  z.object({ t: z.literal("workspace_create"), name: z.string().trim().min(1).max(100) }),
  z.object({ t: z.literal("workspace_rename"), id: z.string(), name: z.string().trim().min(1).max(100) }),
  z.object({ t: z.literal("workspace_delete"), id: z.string() }),
  /** Put a repository in the workspace: an already registered one (`repoId`) or a folder of the daemon machine (`path`, registered on the fly). */
  z.object({ t: z.literal("workspace_add_repo"), id: z.string(), repoId: z.string().optional(), path: z.string().optional() }),
  z.object({ t: z.literal("workspace_remove_repo"), id: z.string(), repoId: z.string() }),
  /** Try an agent on this machine (admin): is it installed, does it start, does it open a session, and (`withReply`) does it answer a short message. */
  z.object({ t: z.literal("agent_check"), id: z.string().min(1).max(100), agent: z.string().min(1).max(100), withReply: z.boolean().default(false) }),
  /** Clone a remote repository into the daemon's data folder and register it; with `workspaceId`, add it to that workspace (admin). */
  z.object({ t: z.literal("repo_clone"), url: z.string().trim().min(1).max(500), workspaceId: z.string().optional() }),
  /** Repository registry. A repo is registered once and reused by any number of sessions and tasks. */
  /** Browse a registered repository as it is on disk (its own checkout), without any session. Read-only. */
  z.object({ t: z.literal("repo_files"), repo: z.string() }),
  /** Search a repository's checkout (see `searchOptions`). The answer is a `search_result` carrying the same `id`. */
  z.object({ t: z.literal("repo_search"), repo: z.string(), ...searchOptions }),
  /** Folder picker for registering a repository (admin): sub-folders of a path on the daemon machine. */
  z.object({ t: z.literal("dir_list"), path: z.string().optional() }),
  z.object({ t: z.literal("repo_file"), repo: z.string(), path: z.string().min(1) }),
  z.object({ t: z.literal("repo_add"), path: z.string().min(1) }),
  z.object({ t: z.literal("repo_remove"), id: z.string() }),
  /** Tasks: a unit of work that can span several repositories and several sessions. */
  z.object({
    t: z.literal("task_create"),
    workspaceId: z.string().optional(),
    title: z.string().trim().min(1).max(200),
    description: z.string().max(20_000).optional(),
    repoIds: z.array(z.string()).max(50).default([]),
  }),
  z.object({
    t: z.literal("task_update"),
    id: z.string(),
    title: z.string().trim().min(1).max(200).optional(),
    description: z.string().max(20_000).optional(),
    status: z.enum(["open", "done"]).optional(),
    repoIds: z.array(z.string()).max(50).optional(),
  }),
  z.object({ t: z.literal("task_delete"), id: z.string() }),
  /**
   * Coordination: the human decides what crosses from one session to another.
   * `text` replaces the proposed text (the human may edit before approving).
   */
  z.object({
    t: z.literal("handoff_decide"),
    id: z.string(),
    decision: z.enum(["approve", "reject"]),
    text: z.string().max(50_000).optional(),
    reason: z.string().max(2000).optional(),
  }),
  /** The human writes the task's shared contract (a new version). `notify`: tell the task's sessions. */
  z.object({ t: z.literal("contract_save"), taskId: z.string(), content: z.string().max(200_000), summary: z.string().max(500).optional(), notify: z.boolean().default(true) }),
  /**
   * Delivery of a task: the order in which its sessions must land, then, per repository of a session (a "mount"),
   * commit -> push -> pull request or local merge. Every one of these is an explicit human action.
   */
  z.object({ t: z.literal("task_order"), taskId: z.string(), order: z.array(z.string()).max(200) }),
  z.object({ t: z.literal("delivery_inspect"), taskId: z.string() }),
  z.object({ t: z.literal("delivery_commit"), session: sessionId, mount: z.string(), message: z.string().trim().min(1).max(5000) }),
  z.object({ t: z.literal("delivery_push"), session: sessionId, mount: z.string(), remote: z.string().max(100).optional() }),
  z.object({
    t: z.literal("delivery_pr"),
    session: sessionId,
    mount: z.string(),
    title: z.string().trim().min(1).max(300),
    body: z.string().max(60_000).default(""),
    /** Open the PR even though an earlier session of the task has not been delivered yet. */
    ignoreOrder: z.boolean().optional(),
  }),
  z.object({
    t: z.literal("delivery_merge"),
    session: sessionId,
    mount: z.string(),
    message: z.string().trim().min(1).max(5000),
    ignoreOrder: z.boolean().optional(),
    /** Admin only: merge although the workspace's checks are not green. The reason is recorded in the session's log. */
    override: z.string().trim().min(OVERRIDE_REASON_MIN).max(OVERRIDE_REASON_MAX).optional(),
  }),
  /** Attach an existing session to a task (or detach with null). */
  /** Change a session option the agent exposes (model, effort, permission mode, …). */
  z.object({ t: z.literal("session_config"), session: sessionId, configId: z.string().min(1), value: z.union([z.string(), z.boolean()]) }),
  /** Ask the agent for the account's usage limits (plan windows, per-model weekly limits). */
  /** Liveness check: the page asks, the daemon answers `pong`. A socket that slept with the tab or the laptop looks open but is dead. */
  z.object({ t: z.literal("ping") }),
  /** A file of the UI build this daemon serves (`/` is index.html), so a page that came through the hosted service can run the same build as the daemon. */
  z.object({ t: z.literal("ui_file"), path: z.string().min(1).max(300) }),
  z.object({ t: z.literal("quota_status"), session: sessionId }),
  z.object({ t: z.literal("session_rename"), session: sessionId, title: z.string().trim().min(1).max(200) }),
  z.object({ t: z.literal("session_task"), session: sessionId, taskId: z.string().nullable() }),
  z.object({ t: z.literal("prompt"), session: sessionId, text: z.string().min(1) }),
  /** optionId = null/absent means "refuse / cancel". */
  z.object({ t: z.literal("permission"), session: sessionId, id: z.string(), optionId: z.string().nullish() }),
  z.object({ t: z.literal("cancel"), session: sessionId }),
  /** Approval rule of a workspace (admin only). See `decide` in rules.ts for how rules combine. */
  z.object({
    t: z.literal("rule_add"),
    workspaceId: z.string().min(1).max(100),
    tool: z.enum([...TOOL_KINDS, "*"]),
    scope: z.enum(["worktree", "any"]),
    action: z.enum(["allow", "ask", "deny"]),
    note: z.string().trim().max(200).optional(),
  }),
  /** Checks of a workspace (admin only): commands run in the worktree of a session to produce evidence. */
  z.object({ t: z.literal("check_add"), workspaceId: z.string().min(1).max(100), name: z.string().trim().min(1).max(60), command: z.string().trim().min(1).max(1000) }),
  z.object({ t: z.literal("check_delete"), id: z.string().min(1).max(100) }),
  /** Run one check (or all of the workspace's) on every repository of a session. */
  z.object({ t: z.literal("check_run"), session: sessionId, checkId: z.string().min(1).max(100).optional() }),
  /** Recipes of a workspace (admin only): named starting points for sessions. */
  z.object({
    t: z.literal("recipe_add"),
    workspaceId: z.string().min(1).max(100),
    name: z.string().trim().min(1).max(60),
    description: z.string().trim().max(300).optional(),
    agent: agentId.optional(),
    model: z.string().trim().max(200).optional(),
    mode: z.string().trim().max(100).optional(),
    prompt: z.string().max(5000).optional(),
    taskTitle: z.string().trim().max(200).optional(),
  }),
  /** The sessions an agent kept on this machine, all projects together (admin only). */
  z.object({ t: z.literal("history_list"), agent: agentId.optional(), /** Only sessions written to in the last `recentMs`. */ recentMs: z.number().positive().optional() }),
  /** Read the conversation of a session kept outside Maalem (admin only); with `cursor`, only what came after. */
  z.object({ t: z.literal("history_open"), ref: z.string().min(1).max(100), agent: agentId.optional(), id: externalId, cursor: z.string().max(60).optional(), all: z.boolean().optional() }),
  /**
   * Keep a copy of sessions an agent holds outside Maalem, so that they can still be read and gone on with once the agent deleted them (admin
   * only). Nothing is started and no worktree is made. Asked again, it brings the copy up to date (and files it under the workspace given, if any). The copies are
   * announced by `kept` (with the progress); the end of the request, and the ones that failed, by `history_done`.
   */
  z.object({ t: z.literal("history_keep"), ref: z.string().min(1).max(100), agent: agentId.optional(), items: z.array(z.object({ id: externalId, /** Where the person files it; only a label. */ workspaceId: z.string().min(1).max(100).optional() })).min(1).max(500) }),
  /** Delete the kept copies (admin only). For good when the agent no longer has the session (`gone` in `history`): ask the person first. */
  z.object({ t: z.literal("history_unkeep"), agent: agentId.optional(), ids: z.array(externalId).min(1).max(500) }),
  /** Put a kept session back in the agent's own history when it is no longer there; never overwrites (admin only). Answered by `history_done`. */
  z.object({ t: z.literal("history_restore"), ref: z.string().min(1).max(100), agent: agentId.optional(), id: externalId }),
  /** What the folders of a workspace change since their default branch (admin only). `external`: the session that is looked at, whose own worktree counts. */
  z.object({ t: z.literal("folder_changes"), ref: z.string().min(1).max(100), workspaceId: z.string().max(100), agent: agentId.optional(), external: externalId.optional() }),
  z.object({ t: z.literal("folder_diff"), ref: z.string().min(1).max(100), workspaceId: z.string().max(100), agent: agentId.optional(), external: externalId.optional(), folder: z.string().max(100), path: z.string().min(1).max(2000), /** Only what is not committed. */ uncommitted: z.boolean().optional() }),
  /** Links between sessions of a workspace: at least one end is a Maalem session of it. */
  z.object({ t: z.literal("link_add"), workspaceId: z.string().min(1).max(100), from: linkEnd, to: linkEnd, kind: z.enum(LINK_KINDS), note: z.string().trim().max(300).optional() }),
  z.object({ t: z.literal("link_delete"), id: z.string().min(1).max(100) }),
  /** Give a Maalem session the gist of the session it is linked to (its title, first request and last exchanges), as a prompt. */
  z.object({ t: z.literal("link_context"), id: z.string().min(1).max(100), session: sessionId }),
  z.object({ t: z.literal("recipe_delete"), id: z.string().min(1).max(100) }),
  z.object({ t: z.literal("rule_delete"), id: z.string().min(1).max(100) }),
  /** Remove a prompt from the queue of a session (its author, or an admin). */
  z.object({ t: z.literal("prompt_cancel"), session: sessionId, id: z.string().min(1).max(100) }),
  /** Move a queued prompt to position `to` (0 = next). Its author, or an admin. */
  z.object({ t: z.literal("prompt_move"), session: sessionId, id: z.string().min(1).max(100), to: z.number().int().min(0).max(100) }),
  /** Restart the agent of a suspended/failed session and restore its context. */
  z.object({ t: z.literal("resume"), session: sessionId }),
  /** Admins: sign the session's agent in again by running the login method it advertised (see the `auth_required` event). */
  z.object({ t: z.literal("agent_login"), session: sessionId, method: z.string().min(1).max(100) }),
  z.object({ t: z.literal("diff"), session: sessionId }),
  /** The Review view's diff for a narrower scope than the whole session; `seq` names the `turn_changes` entry of a turn. */
  z.object({ t: z.literal("review_diff"), ref: z.string().min(1).max(100), session: sessionId, scope: z.enum(["pending", "turn", "all"]), seq: z.number().int().positive().optional() }),
  /** Read-only code browsing, always scoped to the session's worktree. */
  /** The files of a session's worktrees. `known`: the `tag` of the list the page already has, which is then not sent again (a large repository's weighs megabytes). */
  z.object({ t: z.literal("files"), session: sessionId, known: z.string().max(64).optional() }),
  /** Search the session's worktree(s): the text of the files, with include/exclude globs. */
  z.object({ t: z.literal("search"), session: sessionId, ...searchOptions }),
  z.object({ t: z.literal("file"), session: sessionId, path: z.string().min(1) }),
  /** The conversation a first load left out, before `before` (the `from` of its `events`). */
  z.object({ t: z.literal("log_earlier"), session: sessionId, before: z.number().int().positive() }),
  z.object({ t: z.literal("tool_images"), session: sessionId, toolCallId: z.string().min(1).max(200) }),
  /** Review comments anchored on diff lines. Stored by the daemon, shared by every client. */
  z.object({
    t: z.literal("comment_add"),
    session: sessionId,
    path: z.string().min(1).max(1000),
    side: z.enum(["old", "new"]),
    line: z.number().int().positive(),
    lineText: z.string().max(2000),
    text: z.string().trim().min(1).max(10_000),
  }),
  z.object({ t: z.literal("comment_delete"), session: sessionId, id: z.string() }),
  /** Mark a comment resolved (human decision) or reopen it. */
  z.object({ t: z.literal("comment_status"), session: sessionId, id: z.string(), status: z.enum(["open", "resolved"]) }),
  /** Send every open comment (plus an optional general remark) to the agent as one prompt. */
  z.object({ t: z.literal("review_send"), session: sessionId, general: z.string().max(10_000).optional() }),
  z.object({ t: z.literal("close"), session: sessionId, remove: z.boolean().optional() }),
  /**
   * Preview of what a session produces: local servers it started, its docker containers, an API client.
   * The HTTP client only reaches this machine (loopback), never the network.
   */
  z.object({ t: z.literal("preview_scan"), session: sessionId }),
  /** Which Preview panels are worth showing for this session: what runs on the machine, and what its agent asked for. */
  z.object({ t: z.literal("preview_state"), session: sessionId }),
  /** The Web preview from far away: one HTTP request of the previewed page, made on the daemon's machine (loopback only). */
  z.object({ t: z.literal("web_request"), session: sessionId, id: webId, method: z.string().max(10), url: z.string().max(8000), headers: z.array(z.tuple([z.string().max(200), z.string().max(16_000)])).max(100), body: z.string().max(7_000_000).optional() }),
  /** Stop a request still streaming (the page went elsewhere). */
  z.object({ t: z.literal("web_cancel"), session: sessionId, id: webId }),
  /** The previewed page's WebSockets (live reload and such), opened from the daemon's machine. */
  z.object({ t: z.literal("web_ws_open"), session: sessionId, id: webId, url: z.string().max(8000), protocols: z.array(z.string().max(200)).max(10), cookie: z.string().max(16_000).optional() }),
  z.object({ t: z.literal("web_ws_send"), session: sessionId, id: webId, data: z.string().max(7_000_000), binary: z.boolean() }),
  z.object({ t: z.literal("web_ws_close"), session: sessionId, id: webId }),
  z.object({ t: z.literal("docker_logs"), session: sessionId, container: z.string().max(80) }),
  z.object({ t: z.literal("docker_action"), session: sessionId, container: z.string().max(80), action: z.enum(["start", "stop", "restart"]) }),
  /** A message for an extension's daemon half. Its `data` is validated by the extension. */
  z.object({ t: z.literal("ext"), ext: agentId, type: z.string().max(60), data: z.unknown().optional() }),
  /** `source`: an http(s) URL on this machine, or a path inside the session's worktrees (JSON or YAML OpenAPI/Swagger). */
  z.object({ t: z.literal("api_load"), session: sessionId, source: z.string().trim().min(1).max(2000) }),
  z.object({
    t: z.literal("api_request"),
    session: sessionId,
    id: z.string().max(40),
    method: z.string().max(10),
    url: z.string().max(4000),
    headers: z.array(z.object({ name: z.string().max(200), value: z.string().max(8000) })).max(60).default([]),
    body: z.string().max(1_000_000).optional(),
  }),
  /** Team management (admins only). The new token is shown once, to the admin who asked. */
  /** Admin: attach this daemon to an account of a hosted service (shows a code to approve on its website). */
  z.object({ t: z.literal("relay_connect"), url: z.string().trim().url().max(300) }),
  z.object({ t: z.literal("relay_disconnect") }),
  z.object({ t: z.literal("user_create"), name: z.string().trim().min(1).max(60), email: z.string().trim().email().max(200).optional(), role: z.enum(["admin", "member"]).default("member") }),
  z.object({ t: z.literal("user_update"), id: z.string(), name: z.string().trim().min(1).max(60).optional(), email: z.string().trim().email().max(200).nullable().optional(), role: z.enum(["admin", "member"]).optional() }),
  z.object({ t: z.literal("user_rotate"), id: z.string() }),
  z.object({ t: z.literal("user_revoke"), id: z.string() }),
]);
export type ClientMessage = z.infer<typeof ClientMessage>;

