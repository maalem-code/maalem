// Contract between the Maalem daemon and any client (web UI, tests, future CLI).
// Client -> server messages are validated at runtime (zod); server -> client messages are typed.
import { z } from "zod";
import { agentId } from "./ids.js";
import type { RelayLinkStatus } from "./relay.js";
import type { CheckDef } from "./checks.js";
import { LINK_KINDS, type ExternalSession, type SessionLink } from "./history.js";
import type { Recipe } from "./recipes.js";
import { TOOL_KINDS, type ApprovalRule } from "./rules.js";
import type { SettingDef, SettingValues } from "./settings.js";
export * from "./audit.js";
export * from "./checks.js";
export * from "./events.js";
export * from "./ids.js";
export * from "./toolmeta.js";
export * from "./relay.js";
export * from "./sessionfacts.js";
export * from "./history.js";
export * from "./recipes.js";
export * from "./usage.js";
export * from "./queue.js";
export * from "./rules.js";

export * from "./settings.js";

export const SESSION_STATES = ["starting", "idle", "working", "waiting-approval", "suspended", "failed", "closed"] as const;
export type SessionState = (typeof SESSION_STATES)[number];

const sessionId = z.string().min(1);
const linkEnd = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("maalem"), id: sessionId }),
  z.object({ kind: z.literal("external"), agent: agentId, id: z.string().regex(/^[A-Za-z0-9._-]{1,100}$/) }),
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
/** One stage of an agent check; the stages stop at the first one that fails. */
export interface AgentCheckStep {
  id: "available" | "start" | "handshake" | "session" | "reply";
  ok: boolean;
  /** What was found (agent name and version) or why it failed. */
  detail?: string;
}
export interface SearchHit {
  path: string;
  line: number;
  text: string;
}

/**
 * Version of the messages between a page and the daemon. Bump it when a message changes in a way an older page (or daemon) cannot cope
 * with; adding an optional field or a new message does not need it. A page sends it in `hello`; on a mismatch the daemon answers
 * `incompatible` and the page reloads (or tells the person to). A `hello` without a version (scripts) is accepted.
 */
export const PROTOCOL_VERSION = 1;

export const ClientMessage = z.discriminatedUnion("t", [
  /** On (re)connect and when the page switches workspace: scope the page to `workspaceId` (absent = everything) and replay every event after the given per-session cursor. */
  z.object({ t: z.literal("hello"), protocol: z.number().int().optional(), workspaceId: z.string().max(100).optional(), cursors: z.record(z.string(), z.number()).default({}) }),
  /**
   * New session. `repoIds` = registered repositories to mount (one worktree each); `repo` = a path, registered on the fly
   * (convenience / single repo). `taskId` attaches the session to a task.
   */
  z.object({
    t: z.literal("create"),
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
    adopt: z.string().regex(/^[A-Za-z0-9._-]{1,100}$/).optional(),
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
    override: z.string().trim().min(3).max(500).optional(),
  }),
  /** Attach an existing session to a task (or detach with null). */
  /** Change a session option the agent exposes (model, effort, permission mode, …). */
  z.object({ t: z.literal("session_config"), session: sessionId, configId: z.string().min(1), value: z.union([z.string(), z.boolean()]) }),
  /** Ask the agent for the account's usage limits (plan windows, per-model weekly limits). */
  /** Liveness check: the page asks, the daemon answers `pong`. A socket that slept with the tab or the laptop looks open but is dead. */
  z.object({ t: z.literal("ping") }),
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
  z.object({ t: z.literal("history_list"), agent: agentId.optional() }),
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
  z.object({ t: z.literal("diff"), session: sessionId }),
  /** Read-only code browsing, always scoped to the session's worktree. */
  z.object({ t: z.literal("files"), session: sessionId }),
  /** Search the session's worktree(s): the text of the files, with include/exclude globs. */
  z.object({ t: z.literal("search"), session: sessionId, ...searchOptions }),
  z.object({ t: z.literal("file"), session: sessionId, path: z.string().min(1) }),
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

/** `proposed`: written by a reviewer agent, waiting for a human to accept (becomes `open`) or dismiss (`resolved`); never sent to the author agent before that. */
export const COMMENT_STATUSES = ["proposed", "open", "sent", "resolved"] as const;
export type CommentStatus = (typeof COMMENT_STATUSES)[number];

/** `side: "old"` = a deleted line (numbering of the base version); "new" = added/context line in the worktree. */
export type Role = "admin" | "member";

export interface ExtensionSummary {
  id: string;
  name: string;
  version: string;
  description?: string;
  builtin: boolean;
  error?: string;
  /** URL of the UI module of an external extension. */
  ui?: string;
}
export interface AgentSummary {
  id: string;
  label: string;
  description?: string;
  extension: string;
  available: boolean;
  reason?: string;
}
export interface PreviewPort {
  port: number;
  address: string;
  pid: number;
  command: string;
  cwd?: string;
}
export interface PreviewContainer {
  id: string;
  name: string;
  image: string;
  state: string;
  status: string;
  ports: string;
  mine: boolean;
}
export interface ApiParam {
  name: string;
  in: "path" | "query" | "header";
  required: boolean;
  type: string;
  example?: string;
}
export interface ApiOperation {
  id: string;
  method: string;
  path: string;
  summary: string;
  tag: string;
  deprecated: boolean;
  params: ApiParam[];
  body?: { contentType: string; example: string };
}
export interface ApiSpec {
  title: string;
  version: string;
  servers: string[];
  operations: ApiOperation[];
}
export interface ApiResult {
  status: number;
  statusText: string;
  headers: { name: string; value: string }[];
  body: string;
  binary: boolean;
  truncated: boolean;
  ms: number;
  size: number;
}

/** A person of the team. Tokens are never part of this. */
export interface UserInfo {
  id: string;
  name: string;
  email?: string;
  role: Role;
  createdAt: number;
  revoked: boolean;
  /** Connected right now (at least one open page). */
  online: boolean;
  lastSeen?: number;
}

export interface ReviewComment {
  id: string;
  /** User id of the reviewer (absent on comments written before accounts existed). */
  author?: string;
  session: string;
  path: string;
  side: "old" | "new";
  line: number;
  /** The code line as it was when commented, so the comment can be re-anchored if lines move. */
  lineText: string;
  text: string;
  status: CommentStatus;
  createdAt: number;
  sentAt?: number;
}

export interface RepoInfo {
  id: string;
  /** Short unique name, also the directory/prefix of this repo inside a multi-repo session. */
  name: string;
  path: string;
  createdAt: number;
}

/** An allowance usage counts against (plan, per-model weekly limit, extra usage credits), as the agent reports it. */
export interface QuotaPoolInfo {
  poolId: string;
  label?: string | null;
  description?: string | null;
  state?: string | null;
  meters: {
    meterId: string;
    label?: string | null;
    usedPercent?: number | null;
    used?: number | null;
    limit?: number | null;
    remaining?: number | null;
    unit?: string | null;
    /** ISO-8601 duration of the window (PT5H, P7D). */
    window?: string | null;
    status?: string | null;
    resetsAt?: string | null;
  }[];
}

export interface WorkspaceInfo {
  id: string;
  name: string;
  repoIds: string[];
  createdAt: number;
}

export interface TaskInfo {
  id: string;
  workspaceId?: string;
  title: string;
  description: string;
  status: "open" | "done";
  /** Repositories in scope (may span several workspaces/projects). Sessions of the task mount some of them. */
  repoIds: string[];
  createdAt: number;
}

/** One repository checked out in a session: its own worktree and branch. */
export interface MountInfo {
  /** Repo name; paths of a multi-repo session are qualified as `<name>/<path>`. */
  name: string;
  repoId: string;
  repo: string;
  worktree: string;
  branch: string;
}

export type HandoffKind = "message" | "contract";
export type HandoffStatus = "pending" | "approved" | "rejected";

/** Something one session wants to send across: a message to a peer, or a new version of the task contract. Nothing moves until a human approves. */
export interface HandoffInfo {
  id: string;
  /** The task the proposal belongs to. Contract proposals always have one; a message between sessions of a workspace may not. */
  taskId?: string;
  /** The workspace it belongs to (always set for new proposals). */
  workspaceId?: string;
  kind: HandoffKind;
  from: string;
  /** Recipient session (messages only). */
  to?: string;
  /** The message, or the whole proposed contract. */
  text: string;
  summary: string;
  /** Contract proposals: the contract version the proposal was written against. */
  baseVersion?: number;
  status: HandoffStatus;
  reason?: string;
  createdAt: number;
  decidedAt?: number;
  /** User id of the human who approved or rejected it. */
  decidedBy?: string;
}

/** One version of a task's shared contract (API shape, types, rules both sides must respect). */
export interface ContractVersion {
  version: number;
  content: string;
  /** "human", or the id of the session whose proposal was approved. */
  author: string;
  summary: string;
  createdAt: number;
}

export type DeliveryState = "open" | "pushed" | "pr" | "merged";

/** One repository of one session, as seen by the delivery panel of its task. */
export interface DeliveryItem {
  session: string;
  mount: string;
  repo: string;
  branch: string;
  /** Position in the task's order (0 = lands first). */
  rank: number;
  /** Uncommitted changes in the worktree. */
  dirty: boolean;
  changedFiles: number;
  /** Commits on the session branch since it started. */
  ahead: number;
  /** Branch of the source repository this would land on (its current branch). */
  target: string;
  /** Would merging into `target` conflict right now? "unknown" when it cannot be computed. */
  mergeable: "clean" | "conflict" | "unknown";
  remotes: string[];
  state: DeliveryState;
  remote?: string;
  prUrl?: string;
  mergedInto?: string;
  /** Earlier items of the task that are not delivered yet (pull request opened or merged). */
  blockedBy: { session: string; mount: string }[];
  /** The session is working: committing now would race with the agent. */
  busy: boolean;
  /** Local merge needs the source checkout clean and on `target`; says why not, if so. */
  mergeBlocked?: string;
}

export interface SessionSummary {
  /** User id of whoever started the session. */
  createdBy?: string;
  id: string;
  state: SessionState;
  title: string;
  taskId?: string;
  workspaceId?: string;
  /** Shared by the sessions of one race (same prompt, several agents or models) until one is kept. */
  raceId?: string;
  /** Set on a reviewer session: the session whose diff it reviews. */
  reviewOf?: string;
  /** Id of the agent provider running this session. */
  agent: string;
  mounts: MountInfo[];
  /** Directory the agent runs in: the worktree itself (one repo) or a folder holding one worktree per repo. */
  cwd: string;
  createdAt: number;
  pendingApprovals: number;
  /** Prompts typed while the agent was busy, waiting to be sent (see `foldPromptQueue`). */
  queued: number;
  /** Approved messages from other sessions waiting for this one to be free. */
  inboxPending: number;
  lastSeq: number;
  /** The agent process is not running but can be restarted with its context. */
  resumable: boolean;
}

/** Append-only log entry. `data` depends on `kind` (see the typed payloads below). */
export interface SessionEvent {
  seq: number;
  ts: number;
  kind: string;
  data: unknown;
}

export interface PermissionOption {
  optionId: string;
  name: string;
  kind: string;
}
export interface PermissionEventData {
  id: string;
  toolCall?: { toolCallId?: string; title?: string | null; kind?: string | null; rawInput?: unknown };
  options: PermissionOption[];
}

/** Every server message type, checked against `ServerMessage` by the compiler: a new message fails the build until it is listed here. */
export const SERVER_MESSAGE_TYPES = {
  sessions: 1, event: 1, events: 1, repos: 1, workspaces: 1, quota: 1, tasks: 1, handoffs: 1, rules: 1, recipes: 1, links: 1, history: 1, checks: 1,
  preview: 1, ext: 1, extensions: 1, settings: 1, container_logs: 1, api_spec: 1, api_response: 1, me: 1, users: 1, user_token: 1, relay_status: 1, delivery: 1,
  contract: 1, diff: 1, agent_check_result: 1, clone_result: 1, search_result: 1, files: 1, dir_list: 1, repo_files: 1, repo_file: 1, file: 1,
  comments: 1, pong: 1, incompatible: 1, error: 1,
} as const satisfies Record<ServerMessage["t"], 1>;

/** What a page may safely hand to its message handler: an object whose `t` is a message type this version knows. */
export function isServerMessage(x: unknown): x is ServerMessage {
  return typeof x === "object" && x !== null && typeof (x as { t?: unknown }).t === "string" && Object.hasOwn(SERVER_MESSAGE_TYPES, (x as { t: string }).t);
}

export type ServerMessage =
  | { t: "sessions"; list: SessionSummary[] }
  | { t: "event"; session: string; ev: SessionEvent; replay?: boolean }
  /** Replay in one message: a page that gets thousands of single events recomputes its state after each one. */
  | { t: "events"; session: string; list: SessionEvent[]; replay: true }
  | { t: "repos"; list: RepoInfo[] }
  | { t: "workspaces"; list: WorkspaceInfo[] }
  | { t: "quota"; pools: QuotaPoolInfo[] }
  | { t: "tasks"; list: TaskInfo[] }
  | { t: "handoffs"; list: HandoffInfo[] }
  | { t: "rules"; list: ApprovalRule[] }
  | { t: "recipes"; list: Recipe[] }
  | { t: "links"; list: SessionLink[] }
  | { t: "history"; agent: string; sessions: ExternalSession[]; error?: string }
  | { t: "checks"; list: CheckDef[] }
  | { t: "preview"; session: string; mine: PreviewPort[]; others: PreviewPort[]; docker: { ok: true; containers: PreviewContainer[] } | { ok: false; reason: string } }
  /** A message from an extension's daemon half to its UI half. */
  | { t: "ext"; ext: string; type: string; data?: unknown }
  /** Extensions loaded by the daemon and the agents they provide. Sent on connection and when it changes. */
  | { t: "extensions"; list: ExtensionSummary[]; agents: AgentSummary[] }
  /** The registry, and what is set at each scope (the user layer is the receiver's own). */
  | { t: "settings"; schema: SettingDef[]; application: SettingValues; user: SettingValues; workspaces: Record<string, SettingValues> }
  | { t: "container_logs"; session: string; container: string; text: string }
  | { t: "api_spec"; session: string; source: string; spec: ApiSpec }
  | { t: "api_response"; session: string; id: string; result?: ApiResult; error?: string }
  | { t: "me"; user: UserInfo }
  | { t: "users"; list: UserInfo[] }
  | { t: "user_token"; userId: string; name: string; token: string }
  /** Admins only: this daemon's link to the hosted service. */
  | { t: "relay_status"; status: RelayLinkStatus }
  | { t: "delivery"; taskId: string; items: DeliveryItem[] }
  | { t: "contract"; taskId: string; versions: ContractVersion[] }
  | { t: "diff"; session: string; parts: { mount: string; diff: string; status: string }[] }
  /** `changed`: files that differ from where the session started ("A" added or untracked, "M" modified), same path spelling as `files`. */
  | { t: "agent_check_result"; id: string; agent: string; ok: boolean; steps: AgentCheckStep[]; reply?: string }
  | { t: "clone_result"; url: string; repoId?: string; error?: string }
  | { t: "search_result"; id: string; hits: SearchHit[]; truncated: boolean; error?: string }
  | { t: "files"; session: string; files: string[]; changed?: Record<string, "A" | "M"> }
  | { t: "dir_list"; path: string; parent: string | null; home: string; isRepo: boolean; entries: { name: string; isRepo: boolean }[] }
  | { t: "repo_files"; repo: string; files: string[]; changed: Record<string, "A" | "M"> }
  | { t: "repo_file"; repo: string; path: string; content: string; truncated: boolean; binary: boolean }
  | { t: "file"; session: string; path: string; content: string; truncated: boolean; binary: boolean }
  | { t: "comments"; session: string; list: ReviewComment[] }
  | { t: "pong" }
  /** Answer to a `hello` whose protocol version is not the daemon's: nothing else is sent to that page. */
  | { t: "incompatible"; server: number; client: number }
  | { t: "error"; message: string };
