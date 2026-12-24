import { t } from "@/i18n";
import type { HandoffInfo, PendingAsk, SessionSummary } from "@maalem/protocol";

/** Why a session needs the human, most urgent first. */
export type AttentionKind = "approval" | "error" | "handoff" | "done";

export interface AttentionItem {
  sessionId: string;
  kind: AttentionKind;
  title: string;
  /** How many things of this kind (approvals, handoffs). */
  count: number;
  /** The question waiting for an answer (kind `approval`). */
  ask?: PendingAsk;
  /** When it started needing attention (ms), to sort within a kind. */
  since: number;
}

const ORDER: Record<AttentionKind, number> = { approval: 0, error: 1, handoff: 2, done: 3 };

export interface AttentionInput {
  sessions: SessionSummary[];
  handoffs: HandoffInfo[];
  /** Time (ms) the last turn of each session ended. */
  lastTurnEnd: Record<string, number>;
  /** When the human last looked at each session (ms). */
  seenAt: Record<string, number>;
  /** When the human last had this window in front of them: the default for sessions never looked at. */
  lastVisit: number;
}

/**
 * What waits on the human, one item per session (the most urgent reason wins), most urgent first.
 * Nothing here is stored: it is a view of session state, so it clears by itself as the human acts.
 */
export function attentionItems(i: AttentionInput): AttentionItem[] {
  const items: AttentionItem[] = [];
  for (const s of i.sessions) {
    if (s.state === "closed") continue;
    const pendingHandoffs = i.handoffs.filter((h) => h.status === "pending" && h.from === s.id);
    const turnEnd = i.lastTurnEnd[s.id] ?? 0;
    const unseen = turnEnd > (i.seenAt[s.id] ?? i.lastVisit);
    if (s.pendingApprovals > 0 || s.state === "waiting-approval") items.push({ sessionId: s.id, kind: "approval", title: s.title, count: Math.max(1, s.pendingApprovals), ...(s.ask ? { ask: s.ask } : {}), since: turnEnd || s.createdAt });
    else if (s.state === "failed") items.push({ sessionId: s.id, kind: "error", title: s.title, count: 1, since: turnEnd || s.createdAt });
    else if (pendingHandoffs.length) items.push({ sessionId: s.id, kind: "handoff", title: s.title, count: pendingHandoffs.length, since: Math.min(...pendingHandoffs.map((h) => h.createdAt)) });
    else if (unseen && (s.state === "idle" || s.state === "suspended")) items.push({ sessionId: s.id, kind: "done", title: s.title, count: 1, since: turnEnd });
  }
  return items.sort((a, b) => ORDER[a.kind] - ORDER[b.kind] || a.since - b.since);
}

/** One label per kind, read when used so it follows the language. */
export const ATTENTION_LABEL: Record<AttentionKind, string> = {
  get approval() {
    return t("attention.approval");
  },
  get error() {
    return t("attention.error");
  },
  get handoff() {
    return t("attention.handoff");
  },
  get done() {
    return t("attention.done");
  },
};
