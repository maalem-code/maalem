import { eventAs } from "./events.js";

/** A command a workspace runs in a session's worktree to produce evidence (tests, typecheck, lint…). Defined by an admin. */
export interface CheckDef {
  id: string;
  workspaceId: string;
  name: string;
  command: string;
  createdBy?: string;
  createdAt: number;
}

export type CheckStatus = "running" | "passed" | "failed" | "timeout" | "error";

/** The latest run of one check on one mount of a session, folded from `check_started` / `check_finished` events. */
export interface CheckResult {
  runId: string;
  checkId: string;
  name: string;
  command: string;
  mount: string;
  by?: string;
  status: CheckStatus;
  exitCode?: number;
  durationMs?: number;
  /** Last part of the output (stdout and stderr together). */
  output?: string;
  startedAt: number;
  /** A turn ended after this check started: the agent may have changed the code since. */
  stale: boolean;
}

interface Ev {
  seq: number;
  ts: number;
  kind: string;
  data: unknown;
}

/**
 * Latest result per (check, mount). A result is stale when a turn ended after it started: the result then describes code
 * the agent may have changed. Events: `check_started {runId, checkId, name, command, mount, by?}`,
 * `check_finished {runId, status, exitCode?, durationMs?, output?}`.
 */
export function foldChecks(events: Ev[]): CheckResult[] {
  const byKey = new Map<string, CheckResult & { seq: number }>();
  const byRun = new Map<string, CheckResult & { seq: number }>();
  let lastTurnEnd = 0;
  for (const e of events) {
    const started = eventAs(e, "check_started");
    const finished = eventAs(e, "check_finished");
    if (e.kind === "turn_end") lastTurnEnd = e.seq;
    else if (started && typeof started.data.runId === "string" && typeof started.data.checkId === "string") {
      const d = started.data;
      const r = { runId: d.runId, checkId: d.checkId, name: String(d.name ?? ""), command: String(d.command ?? ""), mount: String(d.mount ?? ""), status: "running" as CheckStatus, startedAt: e.ts, stale: false, seq: e.seq, ...(typeof d.by === "string" ? { by: d.by } : {}) };
      byKey.set(`${r.checkId}\0${r.mount}`, r);
      byRun.set(r.runId, r);
    } else if (finished && typeof finished.data.runId === "string") {
      const d = finished.data;
      const r = byRun.get(d.runId);
      if (!r) continue;
      r.status = (["passed", "failed", "timeout", "error"] as const).find((s) => s === d.status) ?? "error";
      if (typeof d.exitCode === "number") r.exitCode = d.exitCode;
      if (typeof d.durationMs === "number") r.durationMs = d.durationMs;
      if (typeof d.output === "string") r.output = d.output;
    }
  }
  return [...byKey.values()].map(({ seq, ...r }) => ({ ...r, stale: r.status !== "running" && lastTurnEnd > seq }));
}

export interface GateOutcome {
  ok: boolean;
  /** Checks never run on this mount. */
  missing: string[];
  failing: string[];
  stale: string[];
  running: string[];
}

/** Can this mount be merged? Every check of the workspace must have run, passed, and not be stale. */
export function checksGate(defs: CheckDef[], results: CheckResult[], mount: string): GateOutcome {
  const out: GateOutcome = { ok: true, missing: [], failing: [], stale: [], running: [] };
  for (const d of defs) {
    const r = results.find((x) => x.checkId === d.id && x.mount === mount);
    if (!r) out.missing.push(d.name);
    else if (r.status === "running") out.running.push(d.name);
    else if (r.status !== "passed") out.failing.push(d.name);
    else if (r.stale) out.stale.push(d.name);
  }
  out.ok = !out.missing.length && !out.failing.length && !out.stale.length && !out.running.length;
  return out;
}

export function describeGate(g: GateOutcome): string {
  // daemon-side text (events, errors), so English; the interface builds its own sentence from the outcome
  const parts = [
    g.failing.length && `failing: ${g.failing.join(", ")}`,
    g.running.length && `running: ${g.running.join(", ")}`,
    g.stale.length && `stale (a turn happened since): ${g.stale.join(", ")}`,
    g.missing.length && `never run: ${g.missing.join(", ")}`,
  ].filter(Boolean);
  return parts.join(" · ");
}
