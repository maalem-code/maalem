import { i18n, formatTag, t } from "@/i18n";
import { describeRule } from "@/lib/protocolText";
import { toolMetaOf, type PermissionEventData, type PermissionOption, type SessionEvent, type TurnPart } from "@maalem/protocol";

export type TranscriptItem =
  | { kind: "user"; key: string; text: string; by?: string }
  | { kind: "agent"; key: string; text: string; /** when the last chunk of this answer arrived */ ts: number }
  | { kind: "thought"; key: string; text: string }
  | {
      kind: "tool";
      key: string;
      title: string;
      toolKind: string;
      status: string;
      /** Agent-side tool name (Bash, Read, Edit…), when the adapter says it. */
      name?: string;
      input?: Record<string, unknown>;
      /** Text the tool returned (code fences stripped). */
      output?: string;
      /** How many images its result carries (their data is asked for when shown). */
      images?: number;
      /** File edits the tool proposes or made. */
      diffs: { path: string; oldText: string; newText: string }[];
      path?: string;
      /** The tool call id the agent knows it by. */
      id?: string;
      /** What a subagent did, when this call started one. */
      children: ToolItem[];
      startedAt: number;
      endedAt?: number;
    }
  | {
      kind: "permission";
      key: string;
      id: string;
      title: string;
      rawInput?: unknown;
      toolKind?: string;
      diffs: { path: string; oldText: string; newText: string }[];
      options: PermissionOption[];
      resolved: boolean;
      chosen?: string | null;
      reason?: string;
    }
  | { kind: "plan"; key: string; entries: { content: string; status: string }[] }
  /** The files a turn changed, or what changed outside one (`outside`); `seq` is the log entry's, to ask for its diff. */
  | { kind: "changes"; key: string; seq: number; parts: TurnPart[]; outside: boolean }
  | { kind: "note"; key: string; text: string; tone?: "error" | "warn"; /** a button the reader can press on this note */ action?: "continue" | "login"; /** the logins the agent offers (action "login") */ logins?: { id: string; name: string }[]; /** where a login stands (the notes `auth_login` writes) */ login?: "started" | "output" | "done" | "failed" }
  /** Something the agent runtime says about itself (not the model): shown small and dismissible. */
  | { kind: "notice"; key: string; title: string; url?: string };

interface ToolContent {
  type?: string;
  path?: string;
  oldText?: string | null;
  newText?: string;
  content?: { text?: string };
}

interface Update {
  sessionUpdate?: string;
  messageId?: string;
  /** A text chunk for messages, a list of blocks for tool calls. */
  content?: { text?: string } | ToolContent[];
  toolCallId?: string;
  title?: string;
  kind?: string;
  status?: string;
  entries?: { content: string; status: string }[];
  name?: string;
  rawInput?: unknown;
  locations?: { path?: string }[];
  toolName?: string;
  parentToolCallId?: string | null;
  /** Legacy: events stored before the neutral fields above (`toolMetaOf` reads both). */
  _meta?: unknown;
}

/** A turn cut short by a daemon stop is not a failure of the agent: say what happened and offer to go on. */
export function interruptedNote(key: string, reason: string): Extract<TranscriptItem, { kind: "note" }> {
  if (/^daemon (restarted|shutdown)/.test(reason)) {
    return { kind: "note", key, text: t("transcriptLib.interrupted"), tone: "warn", action: "continue" };
  }
  return { kind: "note", key, text: t("transcriptLib.interruptedWith", { reason }), tone: "error" };
}

export type ToolItem = Extract<TranscriptItem, { kind: "tool" }>;

const unfence = (t: string) => t.replace(/^```[^\n]*\n/, "").replace(/\n?```\s*$/, "");

/** Merge what a tool_call / tool_call_update carries into the tool row (later updates win). */
function mergeTool(t: ToolItem, u: Update): void {
  if (u.title) t.title = u.title;
  if (u.status) t.status = u.status;
  if (u.kind) t.toolKind = u.kind;
  const name = u.name ?? toolMetaOf(u).name;
  if (name) t.name = name;
  if (u.rawInput && typeof u.rawInput === "object" && Object.keys(u.rawInput).length) t.input = u.rawInput as Record<string, unknown>;
  if (u.locations?.[0]?.path) t.path = u.locations[0].path;
  const images = Array.isArray(u.content) ? u.content.filter((c) => (c.content as { type?: string } | undefined)?.type === "image").length : 0;
  if (images) t.images = images;
  for (const c of Array.isArray(u.content) ? u.content : []) {
    if (c.type === "diff" && c.path) {
      const d = { path: c.path, oldText: c.oldText ?? "", newText: c.newText ?? "" };
      const i = t.diffs.findIndex((x) => x.path === d.path);
      if (i >= 0) t.diffs[i] = d;
      else t.diffs.push(d);
    } else if (c.content?.text) {
      t.output = unfence(c.content.text);
    }
  }
}

/** Fold the append-only event log into what a human wants to read. */
const pasts = new WeakMap<object, { lang: string; items: TranscriptItem[] }>();
export function buildTranscript(events: SessionEvent[]): TranscriptItem[] {
  const out: TranscriptItem[] = [];
  const tools = new Map<string, Extract<TranscriptItem, { kind: "tool" }>>();
  const perms = new Map<string, Extract<TranscriptItem, { kind: "permission" }>>();
  type Streaming = Extract<TranscriptItem, { kind: "agent" | "thought" }>;
  let streaming = null as Streaming | null; // cast: keeps TS from narrowing this to `null`
  /** The person's last message that came through the agent, to add its other blocks to it. */
  let relayed: { item: Extract<TranscriptItem, { kind: "user" }>; id?: string; seq: number } | undefined;

  /** What each restart of the agent writes again ("resumed", "Remote Control connected"): with nothing in between, once is enough. */
  const restarts = new Map<TranscriptItem, "resumed" | "remote">();
  const restart = (what: "resumed" | "remote", item: TranscriptItem) => {
    for (let i = out.length - 1; i >= 0 && restarts.has(out[i]!); i--) if (restarts.get(out[i]!) === what) out.splice(i, 1);
    restarts.set(item, what);
    out.push(item);
  };

  for (const ev of events) {
    const key = String(ev.seq);
    const d = ev.data as Record<string, unknown>;
    switch (ev.kind) {
      case "user_prompt":
        streaming = null;
        out.push({ kind: "user", key, text: String(d.text), ...(typeof d.by === "string" ? { by: d.by } : {}) });
        break;
      case "update": {
        const u = ev.data as Update;
        // what a subagent says or thinks belongs to its own run, not to the conversation
        // "Remote Control connected: …" is the runtime talking, not the model
        const chunk = Array.isArray(u.content) ? undefined : u.content?.text;
        if (u.sessionUpdate === "agent_message_chunk" && chunk && /Remote Control connected/.test(chunk)) {
          streaming = null;
          restart("remote", { kind: "notice", key, title: t("transcriptLib.remoteControl"), url: chunk.match(/https?:\/\/\S+/)?.[0] });
          break;
        }
        if (toolMetaOf(u).parentId && /^(user|agent)_(message|thought)_chunk$/.test(u.sessionUpdate ?? "")) break;
        // what the person wrote elsewhere (the Claude app, through Remote Control) comes back from the agent, not as a `user_prompt`
        if (u.sessionUpdate === "user_message_chunk") {
          streaming = null;
          const text = chunk ?? t("transcriptLib.attachment");
          const id = u.messageId;
          // a picture travels apart from its words, sometimes under another id
          if (relayed && ((id && relayed.id === id) || (chunk === undefined && relayed.seq === ev.seq - 1))) {
            relayed.item.text += `\n${text}`;
            relayed.seq = ev.seq;
          } else {
            relayed = { item: { kind: "user", key, text }, id, seq: ev.seq };
            out.push(relayed.item);
          }
          break;
        }
        if (u.sessionUpdate === "agent_message_chunk" || u.sessionUpdate === "agent_thought_chunk") {
          const kind = u.sessionUpdate === "agent_thought_chunk" ? "thought" : "agent";
          const reuse = streaming && streaming.kind === kind ? streaming : null;
          const cur: Streaming = reuse ?? (kind === "agent" ? { kind: "agent", key, text: "", ts: ev.ts } : { kind: "thought", key, text: "" });
          if (!reuse) {
            streaming = cur;
            out.push(cur);
          }
          if (cur.kind === "agent") cur.ts = ev.ts;
          cur.text += (Array.isArray(u.content) ? undefined : u.content?.text) ?? "";
        } else if (u.sessionUpdate === "tool_call" && u.toolCallId) {
          streaming = null;
          const t: ToolItem = { kind: "tool", key, id: u.toolCallId, title: "", toolKind: "other", status: "pending", diffs: [], children: [], startedAt: ev.ts };
          mergeTool(t, u);
          tools.set(u.toolCallId, t);
          const parentId = toolMetaOf(u).parentId;
          const parent = parentId ? tools.get(parentId) : undefined;
          if (parent) parent.children.push(t);
          else out.push(t);
        } else if (u.sessionUpdate === "tool_call_update" && u.toolCallId) {
          const t = tools.get(u.toolCallId);
          if (t) {
            mergeTool(t, u);
            if (u.status === "completed" || u.status === "failed") t.endedAt = ev.ts;
          }
        } else if (u.sessionUpdate === "plan") {
          streaming = null;
          out.push({ kind: "plan", key, entries: u.entries ?? [] });
        }
        break;
      }
      case "budget_warning":
      case "budget_reached": {
        const used = Number(d.used) || 0, limit = Number(d.limit) || 0;
        const cur = typeof d.currency === "string" ? d.currency : "USD";
        const fmt = (n: number) => new Intl.NumberFormat(formatTag.value, { style: "currency", currency: cur, maximumFractionDigits: 2 }).format(n);
        const scope = t(d.scope === "week" ? "transcriptLib.budgetScopeWeek" : "transcriptLib.budgetScopeSession");
        out.push({ kind: "note", key, text: ev.kind === "budget_warning" ? t("transcriptLib.budgetWarning", { scope, used: fmt(used), limit: fmt(limit) }) : t("transcriptLib.budgetReached", { scope, used: fmt(used), limit: fmt(limit), suffix: t(d.mode === "stop" ? "transcriptLib.budgetStop" : "transcriptLib.budgetWarnOnly") }) });
        break;
      }
      case "auto_approved":
      case "auto_denied": {
        // answered by a workspace rule (the proposal tools of Maalem itself are auto-approved too, without a rule: not shown)
        const r = d.rule as { tool: string; scope: string; action: string } | undefined;
        if (!r) break;
        const tc = d.toolCall as { title?: string | null; kind?: string | null } | undefined;
        out.push({ kind: "note", key, text: t(ev.kind === "auto_approved" ? "transcriptLib.autoApproved" : "transcriptLib.autoDenied", { rule: describeRule(r as never), what: tc?.title ?? tc?.kind ?? t("transcriptLib.action") }) });
        break;
      }
      case "permission": {
        streaming = null;
        const p = ev.data as PermissionEventData;
        const item = {
          kind: "permission" as const,
          key,
          id: p.id,
          title: p.toolCall?.title ?? p.toolCall?.kind ?? t("transcriptLib.action"),
          rawInput: p.toolCall?.rawInput,
          toolKind: p.toolCall?.kind ?? undefined,
          diffs: ((p.toolCall as { content?: ToolContent[] } | undefined)?.content ?? []).flatMap((c) => (c.type === "diff" && c.path ? [{ path: c.path, oldText: c.oldText ?? "", newText: c.newText ?? "" }] : [])),
          options: p.options,
          resolved: false,
        };
        perms.set(p.id, item);
        out.push(item);
        break;
      }
      case "permission_resolved": {
        const p = perms.get(String(d.id));
        if (p) {
          p.resolved = true;
          p.chosen = (d.optionId as string | null) ?? null;
          if (typeof d.reason === "string") p.reason = d.reason;
        }
        break;
      }
      case "turn_changes":
        if (!d.outside) streaming = null;
        out.push({ kind: "changes", key, seq: ev.seq, parts: (d.parts ?? []) as TurnPart[], outside: !!d.outside });
        break;
      case "turn_end":
        streaming = null;
        // a normal end of turn is the absence of activity, not an event worth a line
        if (d.stopReason !== "end_turn") out.push({ kind: "note", key, text: t("transcriptLib.turnEnd", { reason: String(d.stopReason) }) });
        break;
      case "error":
        out.push({ kind: "note", key, text: String(d.message), tone: "error" });
        break;
      case "auth_required": {
        const methods = Array.isArray(d.methods) ? (d.methods as { id?: unknown; name?: unknown }[]).filter((m) => typeof m.id === "string").map((m) => ({ id: String(m.id), name: String(m.name ?? m.id) })) : [];
        out.push({ kind: "note", key, text: t("transcriptLib.authRequired"), tone: "warn", action: "login", logins: methods });
        break;
      }
      case "auth_login": {
        const state = String(d.state) as "started" | "output" | "done" | "failed";
        const text = state === "started" ? t("transcriptLib.loginStarted") : state === "done" ? t("transcriptLib.loginDone") : state === "failed" ? t("transcriptLib.loginFailed", { reason: String(d.text ?? "") }) : String(d.text ?? "");
        if (text) out.push({ kind: "note", key, text, login: state, ...(state === "failed" ? { tone: "error" as const } : {}) });
        break;
      }
      case "interrupted":
        streaming = null;
        out.push(interruptedNote(key, String(d.reason)));
        break;
      case "preview":
        out.push({ kind: "note", key, text: t(d.action === "hide" ? "preview.noteHidden" : "preview.noteShown", { panel: String(d.panel).split(":").pop()!, url: typeof d.url === "string" ? d.url : "" }) });
        break;
      case "session_resumed":
        restart("resumed", { kind: "note", key, text: t("transcriptLib.resumed") });
        break;
      case "imported": {
        const before = d as { entries?: SessionEvent[]; earlier?: number };
        // its numbering is its own: keep its keys apart from this log's
        const own = <T extends TranscriptItem>(i: T): T => ({ ...i, key: `i${i.key}`, ...(i.kind === "tool" ? { children: i.children.map(own) } : {}) });
        if (before.earlier) out.push({ kind: "note", key: `${key}-cut`, text: t("transcriptLib.importedCut") });
        // a whole past conversation that never changes: not read again at every word the agent writes
        const lang = i18n.global.locale.value;
        const read = pasts.get(d)?.lang === lang ? pasts.get(d)!.items : buildTranscript(before.entries ?? []).map(own);
        pasts.set(d, { lang, items: read });
        out.push(...read, { kind: "note", key, text: t("transcriptLib.importedEnd") });
        break;
      }
      case "context_lost":
        if (!events.some((e) => e.kind === "user_prompt" || e.kind === "adopted")) break; // nothing was said yet: there was nothing to lose
        out.push({ kind: "note", key, text: t("transcriptLib.contextLost"), tone: "error" });
        break;
    }
  }
  return out;
}
