import type { SessionEvent, SessionState } from "./index.js";
import type { TurnPart } from "./types.js";

/** A tool call as the agent describes it; only what Maalem reads is typed. */
export interface EventToolCall {
  toolCallId?: string;
  title?: string | null;
  kind?: string | null;
  rawInput?: unknown;
  locations?: { path?: string }[] | null;
}

export interface EventOption {
  optionId: string;
  name: string;
  kind: string;
}

/** The approval rule that decided (or was shown with) a permission request. */
export interface RuleNote {
  id: string;
  tool: string;
  scope: string;
  action: string;
}

/**
 * What each kind of entry in a session's log carries. The log stays plain JSON on the wire and in SQLite (`SessionEvent`: old data may
 * lack fields), but everything that WRITES an entry goes through `Session.emit` / `Session.note`, which check the payload against this
 * table, and everything that READS one can narrow with `eventAs`.
 * Add a kind here first; `bun run typecheck` then lists what must handle it.
 */
export interface EventPayloads {
  // ---- the agent process and the session itself
  /** `reviewFrom`: by repository, the commit its review starts at when the branch already held work. `carried`: how many uncommitted files came along, when that was asked. */
  adopted: { agent: string; externalId: string; by?: string; reviewFrom?: Record<string, string>; carried?: number };
  /** The conversation an adopted session had before, for people to read. One event that wraps it, so that no other reader (usage, audit, queue…) takes it for what happened here. */
  imported: { entries: SessionEvent[]; earlier: number };
  worktree: { cwd: string; mounts: { name: string; dir: string; branch: string; base: string }[] };
  initialized: { agentInfo: unknown; agentCapabilities: unknown; authMethods: unknown };
  session_created: { acpSessionId: string; modes: unknown; configOptions: unknown };
  session_resumed: { acpSessionId: string | null; via: "resume" | "load"; configOptions: unknown };
  context_lost: { message: string; previous: string | null };
  confinement: { mode: "files" | "off"; engine?: string; writable?: string[]; denyRead?: string[]; network?: "open" };
  state: { state: SessionState };
  mode: { mode?: string };
  agent_log: { text: string };
  agent_exit: { code: number | null; signal: string | null };
  fs_write: { path: string };
  /** An ACP `session/update` notification, as received. */
  update: { sessionUpdate: string; kind?: string | null; status?: string | null; configOptions?: unknown; toolName?: string; parentToolCallId?: string | null };
  error: { message: string };
  /** The agent refused to work until it is signed in again: the ways to do it from Maalem (a person picks one; see `agent_login`). */
  auth_required: { methods: { id: string; name: string; description?: string }[] };
  /** A person ran an agent's login on the daemon's machine: what it printed, then how it ended. */
  auth_login: { method: string; state: "started" | "output" | "done" | "failed"; text?: string; by?: string };
  renamed: { from: string; to: string; by: string };
  /** The session got a title without a person naming it: from the first prompt, from the agent, or for a review. */
  titled: { title: string; source: "prompt" | "agent" | "review" };
  suspended: { reason: string; active: boolean };
  interrupted: { reason: string };
  // ---- turns and prompts
  user_prompt: { text: string; by?: string };
  turn_end: { stopReason?: string; usage: unknown; quota: unknown };
  /** What changed in the worktrees; `outside`: not during a turn started from Maalem. */
  turn_changes: { parts: TurnPart[]; outside?: boolean };
  prompt_queued: { id: string; text: string; front?: boolean; by?: string };
  prompt_dequeued: { id: string; reason: "sent" | "cancelled"; by?: string };
  prompt_queue_moved: { id: string; to: number };
  // ---- approvals
  permission: { id: string; toolCall?: EventToolCall; options: EventOption[]; rule?: RuleNote };
  permission_resolved: { id: string; optionId: string | null; by?: string; reason?: string };
  auto_approved: { toolCall?: EventToolCall; optionId: string; rule?: RuleNote };
  auto_denied: { toolCall?: EventToolCall; optionId: string; rule?: RuleNote };
  // ---- checks
  check_started: { runId: string; checkId: string; name: string; command: string; mount: string; by?: string };
  check_finished: { runId: string; status: string; exitCode?: number; durationMs?: number; output: string };
  check_override: { mount: string; reason: string; by: string; detail: string };
  // ---- review
  review_comment: { path: string; line: number; side: string; text: string; by: string; proposed?: boolean };
  review_comment_deleted: { path?: string; line?: number; by: string };
  review_comment_status: { path: string; line: number; from: string; status: string; by: string; proposed?: boolean };
  review_requested: { by: string; reviewer: string; agent: string };
  // ---- delivery and coordination
  delivery: { action: string; mount?: string; by: string; message?: string; title?: string; remote?: string; forge?: string; failed?: boolean };
  race_kept: { by: string; discarded: { id: string; agent: string; title: string }[] };
  handoff_decided: { handoffId: string; kind: string; to?: string; decision: "approve" | "reject"; summary: string; by: string; reason?: string };
  message_sent: { to: string; direct: boolean; text: string };
  /** The session's agent showed or hid a Preview panel (tool `preview`). */
  preview: { panel: string; action: "show" | "hide"; url?: string };
  message_received: { from: string; direct: boolean };
  task_deleted: { by: string; title?: string };
  budget_warning: BudgetNote;
  budget_reached: BudgetNote;
}

export interface BudgetNote {
  scope: string;
  used: number;
  limit: number;
  currency: string;
  week?: number;
  mode: string;
}

export type EventKind = keyof EventPayloads;
export type EventData<K extends EventKind> = EventPayloads[K];

/** Every known entry, as a discriminated union (`switch (e.kind)` narrows `e.data`). */
export type TypedEvent = { [K in EventKind]: { seq: number; ts: number; kind: K; data: EventData<K> } }[EventKind];

/** The kinds a human action records through `Session.note`: not the agent's or the session's own bookkeeping. */
export type NoteKind = "error" | "auth_login" | "race_kept" | "renamed" | "review_comment" | "review_comment_deleted" | "review_comment_status" | "review_requested" | "delivery" | "task_deleted" | "handoff_decided" | "message_sent" | "message_received" | "preview" | "budget_warning" | "budget_reached";

const KINDS: Record<EventKind, 1> = {
  adopted: 1, imported: 1, worktree: 1, initialized: 1, session_created: 1, session_resumed: 1, context_lost: 1, confinement: 1, state: 1, mode: 1, agent_log: 1, agent_exit: 1,
  fs_write: 1, update: 1, error: 1, auth_required: 1, auth_login: 1, renamed: 1, titled: 1, suspended: 1, interrupted: 1, user_prompt: 1, turn_end: 1, turn_changes: 1, prompt_queued: 1, prompt_dequeued: 1, prompt_queue_moved: 1,
  permission: 1, permission_resolved: 1, auto_approved: 1, auto_denied: 1, check_started: 1, check_finished: 1, check_override: 1, review_comment: 1,
  review_comment_deleted: 1, review_comment_status: 1, review_requested: 1, delivery: 1, race_kept: 1, handoff_decided: 1, message_sent: 1, message_received: 1, preview: 1,
  task_deleted: 1, budget_warning: 1, budget_reached: 1,
};

export const isEventKind = (kind: string): kind is EventKind => Object.hasOwn(KINDS, kind);

/**
 * The entry as its typed form when it has that kind and an object payload, otherwise undefined. The payload is NOT validated field by field:
 * entries written by older versions may lack newer fields, so readers still treat optional-looking fields defensively.
 */
export function eventAs<K extends EventKind>(e: SessionEvent, kind: K): { seq: number; ts: number; kind: K; data: EventData<K> } | undefined {
  return e.kind === kind && typeof e.data === "object" && e.data !== null ? (e as { seq: number; ts: number; kind: K; data: EventData<K> }) : undefined;
}
