import { budgetState, foldUsage, weekStart, type BudgetState, type SessionEvent, type SessionState } from "@maalem/protocol";

/** What the budgets need to know about a session. */
export interface BudgetedSession {
  id: string;
  workspaceId?: string | undefined;
  state: SessionState;
  events: SessionEvent[];
}

export interface BudgetView {
  scope: "session" | "week";
  used: number;
  limit: number;
  state: BudgetState;
  currency: string;
  week: number;
}

export interface BudgetNote {
  kind: "budget_warning" | "budget_reached";
  data: { scope: "session" | "week"; used: number; limit: number; currency: string; week: number; mode: string };
}

const money = (n: number, cur: string) => new Intl.NumberFormat("fr-FR", { style: "currency", currency: cur, maximumFractionDigits: 2 }).format(n);

/**
 * Cost budgets: per session and per workspace week, from the usage the agents report (`foldUsage`). Settings come from the
 * workspace (`budget.session.cost`, `budget.weekly.cost`, `budget.warnAt`, `budget.mode`: `stop` refuses prompts once a budget is
 * reached, anything else only warns). Pure decisions: the caller says the notes and stops the turn.
 */
export class BudgetService {
  private cache = new Map<string, { n: number; usage: ReturnType<typeof foldUsage> }>();

  constructor(
    private readonly deps: {
      sessions: () => Iterable<BudgetedSession>;
      setting: <T extends boolean | number | string>(workspaceId: string | undefined, key: string) => T | undefined;
      now?: () => number;
    },
  ) {}

  private usageOf(s: BudgetedSession) {
    const hit = this.cache.get(s.id);
    if (hit && hit.n === s.events.length) return hit.usage;
    const usage = foldUsage(s.events);
    this.cache.set(s.id, { n: s.events.length, usage });
    return usage;
  }

  of(s: BudgetedSession): { views: BudgetView[]; mode: string; warnAt: number } {
    const w = s.workspaceId;
    const num = (k: string) => this.deps.setting<number>(w, k) ?? 0;
    const warnAt = this.deps.setting<number>(w, "budget.warnAt") ?? 80;
    const mode = this.deps.setting<string>(w, "budget.mode") ?? "stop";
    const mine = this.usageOf(s);
    const wk = weekStart((this.deps.now ?? Date.now)());
    let week = 0;
    for (const x of this.deps.sessions()) if (x.workspaceId === w) week += this.usageOf(x).entries.filter((e) => e.ts >= wk).reduce((c, e) => c + e.cost, 0);
    return {
      mode, warnAt,
      views: [
        { scope: "session", used: mine.cost, limit: num("budget.session.cost"), state: budgetState(mine.cost, num("budget.session.cost"), warnAt), currency: mine.currency, week: 0 },
        { scope: "week", used: week, limit: num("budget.weekly.cost"), state: budgetState(week, num("budget.weekly.cost"), warnAt), currency: mine.currency, week: wk },
      ],
    };
  }

  /** Why this session may not get a new prompt (a budget is used up in `stop` mode), or undefined. */
  block(s: BudgetedSession): string | undefined {
    const { views, mode } = this.of(s);
    if (mode !== "stop") return undefined;
    const v = views.find((x) => x.state === "reached");
    return v ? `Budget atteint (${money(v.used, v.currency)} sur ${money(v.limit, v.currency)} ${v.scope === "week" ? "cette semaine pour le workspace" : "pour cette session"}) : un admin peut le relever dans les paramètres du workspace.` : undefined;
  }

  /** What to say now (each budget and level once) and whether a running turn must be stopped. */
  check(s: BudgetedSession): { notes: BudgetNote[]; stop: boolean } {
    const { views, mode } = this.of(s);
    const notes: BudgetNote[] = [];
    let stop = false;
    for (const v of views) {
      if (v.state !== "warn" && v.state !== "reached") continue;
      const kind = v.state === "warn" ? "budget_warning" : "budget_reached";
      const said = s.events.some((e) => {
        const d = e.data as { scope?: string; limit?: number; week?: number };
        return e.kind === kind && d.scope === v.scope && d.limit === v.limit && d.week === v.week;
      });
      if (!said) notes.push({ kind, data: { scope: v.scope, used: v.used, limit: v.limit, currency: v.currency, week: v.week, mode } });
      if (v.state === "reached" && mode === "stop" && (s.state === "working" || s.state === "waiting-approval")) stop = true;
    }
    return { notes, stop };
  }
}
