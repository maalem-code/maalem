/** Token counts of one or several turns. */
export interface Tokens {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  total: number;
}
export const noTokens = (): Tokens => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 });
export const addTokens = (a: Tokens, b: Tokens): Tokens => ({ input: a.input + b.input, output: a.output + b.output, cacheRead: a.cacheRead + b.cacheRead, cacheWrite: a.cacheWrite + b.cacheWrite, total: a.total + b.total });

/** What one turn of a session used: tokens, and the cost the agent reported while it ran. `by` = who sent the prompt. */
export interface UsageEntry {
  ts: number;
  by?: string;
  tokens: Tokens;
  cost: number;
}

interface Ev {
  seq: number;
  ts: number;
  kind: string;
  data: unknown;
}
type Raw = Record<string, unknown>;
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0);

/**
 * Per-turn usage of a session, from its event log (nothing is stored for it). Tokens come from each `turn_end`;
 * the agent reports a running cost per session (`usage_update`), which is turned into the increase since the previous report
 * and given to the turn it happened in (a cost that went down means the agent restarted its count: the new value is the increase).
 */
export function foldUsage(events: Ev[]): { entries: UsageEntry[]; tokens: Tokens; cost: number; currency: string } {
  const entries: UsageEntry[] = [];
  let by: string | undefined;
  let last = 0;
  let pending = 0;
  let pendingTs = 0;
  let currency = "USD";
  const flush = (e: Pick<UsageEntry, "ts" | "tokens">) => {
    entries.push({ ts: e.ts, ...(by ? { by } : {}), tokens: e.tokens, cost: pending });
    pending = 0;
  };
  for (const ev of events) {
    const d = (ev.data ?? {}) as Raw;
    if (ev.kind === "user_prompt") by = typeof d.by === "string" ? d.by : undefined;
    else if (ev.kind === "update" && d.sessionUpdate === "usage_update") {
      const c = d.cost as Raw | undefined;
      if (c && typeof c.amount === "number" && Number.isFinite(c.amount) && c.amount >= 0) {
        pending += c.amount >= last ? c.amount - last : c.amount;
        pendingTs = ev.ts;
        last = c.amount;
        if (typeof c.currency === "string" && c.currency) currency = c.currency;
      }
    } else if (ev.kind === "turn_end") {
      const u = (d.usage ?? (d.quota as Raw | undefined)?.token_count) as Raw | null | undefined;
      const tokens = noTokens();
      if (u) {
        tokens.input = num(u.inputTokens);
        tokens.output = num(u.outputTokens);
        tokens.cacheRead = num(u.cachedReadTokens ?? u.cachedInputTokens);
        tokens.cacheWrite = num(u.cachedWriteTokens);
        tokens.total = num(u.totalTokens) || tokens.input + tokens.output + tokens.cacheRead + tokens.cacheWrite;
      }
      flush({ ts: ev.ts, tokens });
    }
  }
  if (pending > 0) flush({ ts: pendingTs, tokens: noTokens() }); // cost reported by a turn that has not ended yet
  return { entries, tokens: entries.reduce((t, e) => addTokens(t, e.tokens), noTokens()), cost: entries.reduce((n, e) => n + e.cost, 0), currency };
}

/** Monday 00:00 UTC of the week of `ts` (weeks are the same for everyone, whatever their time zone). */
export function weekStart(ts: number): number {
  const d = new Date(ts);
  const day = (d.getUTCDay() + 6) % 7; // Monday = 0
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day);
}

export interface UsageSource {
  id: string;
  title: string;
  taskId?: string;
  createdBy?: string;
  entries: UsageEntry[];
}
export type UsageGroup = "session" | "task" | "person" | "week";
export interface UsageRow {
  key: string;
  tokens: Tokens;
  cost: number;
  turns: number;
}

/** Sums usage by session, task, person (who sent the prompt, else who started the session) or week. `since` keeps only turns from that time on. */
export function groupUsage(sources: UsageSource[], by: UsageGroup, since = 0): UsageRow[] {
  const rows = new Map<string, UsageRow>();
  for (const s of sources) {
    for (const e of s.entries) {
      if (e.ts < since) continue;
      const key = by === "session" ? s.id : by === "task" ? s.taskId ?? "" : by === "person" ? e.by ?? s.createdBy ?? "" : String(weekStart(e.ts));
      const r = rows.get(key) ?? { key, tokens: noTokens(), cost: 0, turns: 0 };
      r.tokens = addTokens(r.tokens, e.tokens);
      r.cost += e.cost;
      r.turns += e.tokens.total > 0 || e.cost === 0 ? 1 : 0;
      rows.set(key, r);
    }
  }
  const out = [...rows.values()];
  return by === "week" ? out.sort((a, b) => Number(b.key) - Number(a.key)) : out.sort((a, b) => b.cost - a.cost || b.tokens.total - a.tokens.total);
}

export type BudgetState = "off" | "ok" | "warn" | "reached";
/** `limit` 0 = no budget. `warnAt` is a percentage (80 = warn from 80 % of the limit). */
export function budgetState(used: number, limit: number, warnAt = 80): BudgetState {
  if (!(limit > 0)) return "off";
  if (used >= limit) return "reached";
  return used >= (limit * warnAt) / 100 ? "warn" : "ok";
}
