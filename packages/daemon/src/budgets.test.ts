import { describe, expect, test } from "bun:test";
import type { SessionEvent } from "@maalem/protocol";
import { BudgetService, type BudgetedSession } from "./budgets.js";

const NOW = Date.UTC(2026, 5, 17, 12); // a Wednesday
let seq = 0;
const cost = (amount: number, ts = NOW): SessionEvent => ({ seq: ++seq, ts, kind: "update", data: { sessionUpdate: "usage_update", cost: { amount, currency: "EUR" } } });
const turn = (ts = NOW): SessionEvent => ({ seq: ++seq, ts, kind: "turn_end", data: { usage: null, quota: null } });
const session = (id: string, events: SessionEvent[], o: Partial<BudgetedSession> = {}): BudgetedSession => ({ id, workspaceId: "w", state: "idle", events, ...o });

const service = (all: BudgetedSession[], settings: Record<string, number | string> = {}) =>
  new BudgetService({ sessions: () => all, now: () => NOW, setting: ((_w: string | undefined, k: string) => settings[k]) as never });

describe("BudgetService", () => {
  test("with no limit nothing is blocked or said", () => {
    const s = session("a", [cost(5), turn()]);
    const b = service([s]);
    expect(b.block(s)).toBeUndefined();
    expect(b.check(s)).toEqual({ notes: [], stop: false });
  });
  test("reaching the session limit in stop mode blocks new prompts, with the amounts", () => {
    const s = session("a", [cost(10), turn()]);
    const msg = service([s], { "budget.session.cost": 10 }).block(s);
    expect(msg).toContain("Budget atteint");
    expect(msg).toContain("pour cette session");
  });
  test("warn mode never blocks", () => {
    const s = session("a", [cost(10), turn()]);
    expect(service([s], { "budget.session.cost": 10, "budget.mode": "warn" }).block(s)).toBeUndefined();
  });
  test("the weekly budget adds every session of the workspace, not other workspaces, not last week", () => {
    const mine = session("a", [cost(4), turn()]);
    const mate = session("b", [cost(4), turn()]);
    const other = session("c", [cost(100), turn()], { workspaceId: "x" });
    const old = session("d", [cost(100, NOW - 14 * 86_400_000), turn(NOW - 14 * 86_400_000)]);
    const b = service([mine, mate, other, old], { "budget.weekly.cost": 10 });
    const week = b.of(mine).views.find((v) => v.scope === "week")!;
    expect(week.used).toBe(8);
    expect(week.state).not.toBe("reached");
    expect(service([mine, mate], { "budget.weekly.cost": 8 }).block(mine)).toContain("cette semaine");
  });
  test("a warning and a reached notice are each said once", () => {
    const s = session("a", [cost(8.5), turn()]);
    const b = service([s], { "budget.session.cost": 10, "budget.warnAt": 80 });
    const first = b.check(s);
    expect(first.notes.map((n) => n.kind)).toEqual(["budget_warning"]);
    s.events.push({ seq: ++seq, ts: NOW, kind: first.notes[0]!.kind, data: first.notes[0]!.data });
    expect(b.check(s).notes).toEqual([]); // already said
    s.events.push(cost(10.5));
    expect(b.check(s).notes.map((n) => n.kind)).toEqual(["budget_reached"]);
  });
  test("a running turn is stopped when the budget is reached in stop mode only", () => {
    const run = session("a", [cost(12)], { state: "working" });
    expect(service([run], { "budget.session.cost": 10 }).check(run).stop).toBe(true);
    expect(service([run], { "budget.session.cost": 10, "budget.mode": "warn" }).check(run).stop).toBe(false);
    const idle = session("b", [cost(12)]);
    expect(service([idle], { "budget.session.cost": 10 }).check(idle).stop).toBe(false);
  });
  test("usage is recomputed when the log grows", () => {
    const s = session("a", [cost(1), turn()]);
    const b = service([s], { "budget.session.cost": 10 });
    expect(b.of(s).views[0]!.used).toBe(1);
    s.events.push(cost(3));
    expect(b.of(s).views[0]!.used).toBe(3);
  });
});
