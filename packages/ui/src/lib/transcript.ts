import type { PermissionEventData, PermissionOption, SessionEvent } from "@maalem/protocol";

export type TranscriptItem =
  | { kind: "user"; key: string; text: string; by?: string }
  | { kind: "agent"; key: string; text: string }
  | { kind: "thought"; key: string; text: string }
  | { kind: "tool"; key: string; title: string; toolKind: string; status: string }
  | {
      kind: "permission";
      key: string;
      id: string;
      title: string;
      rawInput?: unknown;
      options: PermissionOption[];
      resolved: boolean;
      chosen?: string | null;
      reason?: string;
    }
  | { kind: "plan"; key: string; entries: { content: string; status: string }[] }
  | { kind: "note"; key: string; text: string; tone?: "error" };

interface Update {
  sessionUpdate?: string;
  content?: { text?: string };
  toolCallId?: string;
  title?: string;
  kind?: string;
  status?: string;
  entries?: { content: string; status: string }[];
}

/** Fold the append-only event log into what a human wants to read. */
export function buildTranscript(events: SessionEvent[]): TranscriptItem[] {
  const out: TranscriptItem[] = [];
  const tools = new Map<string, Extract<TranscriptItem, { kind: "tool" }>>();
  const perms = new Map<string, Extract<TranscriptItem, { kind: "permission" }>>();
  type Streaming = Extract<TranscriptItem, { kind: "agent" | "thought" }>;
  let streaming = null as Streaming | null; // cast: keeps TS from narrowing this to `null`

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
        if (u.sessionUpdate === "agent_message_chunk" || u.sessionUpdate === "agent_thought_chunk") {
          const kind = u.sessionUpdate === "agent_thought_chunk" ? "thought" : "agent";
          const reuse = streaming && streaming.kind === kind ? streaming : null;
          const cur: Streaming = reuse ?? (kind === "agent" ? { kind: "agent", key, text: "" } : { kind: "thought", key, text: "" });
          if (!reuse) {
            streaming = cur;
            out.push(cur);
          }
          cur.text += u.content?.text ?? "";
        } else if (u.sessionUpdate === "tool_call" && u.toolCallId) {
          streaming = null;
          const t = { kind: "tool" as const, key, title: u.title ?? "", toolKind: u.kind ?? "other", status: u.status ?? "pending" };
          tools.set(u.toolCallId, t);
          out.push(t);
        } else if (u.sessionUpdate === "tool_call_update" && u.toolCallId) {
          const t = tools.get(u.toolCallId);
          if (t) {
            if (u.title) t.title = u.title;
            if (u.status) t.status = u.status;
            if (u.kind) t.toolKind = u.kind;
          }
        } else if (u.sessionUpdate === "plan") {
          streaming = null;
          out.push({ kind: "plan", key, entries: u.entries ?? [] });
        }
        break;
      }
      case "permission": {
        streaming = null;
        const p = ev.data as PermissionEventData;
        const item = {
          kind: "permission" as const,
          key,
          id: p.id,
          title: p.toolCall?.title ?? p.toolCall?.kind ?? "action",
          rawInput: p.toolCall?.rawInput,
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
      case "turn_end":
        streaming = null;
        out.push({ kind: "note", key, text: `fin du tour (${String(d.stopReason)})` });
        break;
      case "error":
        out.push({ kind: "note", key, text: String(d.message), tone: "error" });
        break;
      case "interrupted":
        streaming = null;
        out.push({ kind: "note", key, text: `tour interrompu (${String(d.reason)})`, tone: "error" });
        break;
      case "session_resumed":
        out.push({ kind: "note", key, text: "session reprise, contexte de l'agent restauré" });
        break;
      case "context_lost":
        out.push({ kind: "note", key, text: "contexte de l'agent perdu: nouvelle conversation dans le même worktree", tone: "error" });
        break;
    }
  }
  return out;
}
