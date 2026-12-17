import { isAgentCall, type ToolItem } from "./toolview";
import type { TranscriptItem } from "./transcript";

export interface AgentRun {
  key: string;
  title: string;
  /** `subagent_type` (Explore, general-purpose…) when the agent says it. */
  type?: string;
  status: "running" | "done" | "failed";
  seconds?: number;
  tool: ToolItem;
  /** Calls the subagent made, however deep. */
  calls: number;
}

const count = (t: ToolItem): number => t.children.reduce((n, c) => n + 1 + count(c), 0);

/** The subagents of a session, in the order they were started. */
export function agentRuns(items: TranscriptItem[], now = Date.now()): AgentRun[] {
  const out: AgentRun[] = [];
  const visit = (t: ToolItem) => {
    if (isAgentCall(t)) {
      const running = t.status === "pending" || t.status === "in_progress";
      const end = t.endedAt ?? (running ? now : undefined);
      out.push({
        key: t.key,
        title: String(t.input?.description ?? t.title),
        ...(typeof t.input?.subagent_type === "string" ? { type: t.input.subagent_type } : {}),
        status: running ? "running" : t.status === "failed" ? "failed" : "done",
        ...(end !== undefined && end >= t.startedAt ? { seconds: Math.round((end - t.startedAt) / 1000) } : {}),
        tool: t,
        calls: count(t),
      });
    }
    t.children.forEach(visit);
  };
  for (const i of items) if (i.kind === "tool") visit(i);
  return out;
}

export function fmtDuration(s: number): string {
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  return `${m} min${s % 60 ? ` ${s % 60} s` : ""}`;
}
