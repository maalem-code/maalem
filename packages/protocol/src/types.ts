// Shapes shared by the client and server messages (what the daemon tells pages about its sessions, tasks, repositories, …).
import type { SettingDef, SettingValues } from "./settings.js";
import type { CheckDef } from "./checks.js";
import type { ExternalSession, SessionLink } from "./history.js";
import type { Recipe } from "./recipes.js";
import type { ApprovalRule } from "./rules.js";

export const SESSION_STATES = ["starting", "idle", "working", "waiting-approval", "suspended", "failed", "closed"] as const;
export type SessionState = (typeof SESSION_STATES)[number];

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
  /** The agent keeps sessions of its own on this machine that Maalem can list, adopt and link (`history_list`). */
  hasHistory?: boolean;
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

/** The title of a session nobody has named yet, as the daemon sends it: the page shows its own words instead. */
export const UNTITLED = "(sans titre)";

export interface PendingAsk {
  id: string;
  /** What the agent wants to do, as it titles it (a command, a file…), shortened. */
  title: string;
  options: { optionId: string; kind: string; name: string }[];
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
  /** Shell command that goes on with this conversation in the agent's own program, once something was said. */
  continueCommand?: string;
  pendingApprovals: number;
  /** Prompts typed while the agent was busy, waiting to be sent (see `foldPromptQueue`). */
  queued: number;
  /** The first approval the session waits on: enough to show the question (and answer it) without opening the session. */
  ask?: PendingAsk;
  /** Options (model, mode…) chosen during a turn, by config id: applied when it ends. */
  pendingConfig?: Record<string, string | boolean>;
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


/** One file changed between two pictures of a worktree. */
export interface TurnFile {
  path: string;
  status: "A" | "D" | "M";
  adds: number;
  dels: number;
  /** Came with commits of the default branch brought into this one; not written by this session in that time. */
  incoming?: boolean;
}

/** What changed in one repository during a stretch of a session; `from` and `to` are git trees. */
export interface TurnPart {
  mount: string;
  from: string;
  to: string;
  files: TurnFile[];
  /** Files left out of `files`. */
  more?: number;
}

/** A commit of a session's branch, for the Review view. */
export interface ReviewCommit {
  mount: string;
  hash: string;
  subject: string;
  at: number;
  /** Already on the default branch. */
  onMain: boolean;
}

/** What the Review view shows: what the default branch does not have, one turn, or everything since the session started. */
export type ReviewScope = "pending" | "turn" | "all";
