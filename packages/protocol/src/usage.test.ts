import { describe, expect, test } from "bun:test";
import { budgetState, foldUsage, groupUsage, weekStart } from "./usage.js";

let seq = 0;
const T0 = Date.UTC(2026, 11, 14, 9); // a Monday
const ev = (kind: string, data: unknown, ts = T0 + ++seq * 1000) => ({ seq, ts, kind, data });
const cost = (amount: number) => ev("update", { sessionUpdate: "usage_update", used: 1, size: 2, cost: { amount, currency: "USD" } });
const turn = (n: number, ts?: number) => ev("turn_end", { stopReason: "end_turn", usage: { inputTokens: n, outputTokens: n, totalTokens: 2 * n } }, ts);

describe("foldUsage", () => {
  test("a turn gets its tokens and the cost increase reported while it ran, attributed to who prompted", () => {
    seq = 0;
    const u = foldUsage([ev("user_prompt", { text: "a", by: "u1" }), cost(0.2), cost(0.5), turn(10), ev("user_prompt", { text: "b", by: "u2" }), cost(0.9), turn(5)]);
    expect(u.entries.map((e) => [e.by, e.cost.toFixed(2), e.tokens.total])).toEqual([["u1", "0.50", 20], ["u2", "0.40", 10]]);
    expect(u.cost).toBeCloseTo(0.9);
    expect(u.tokens.total).toBe(30);
  });
  test("a cost that went down is a restarted count, not a refund", () => {
    seq = 0;
    expect(foldUsage([cost(1), turn(1), cost(0.25), turn(1)]).cost).toBeCloseTo(1.25);
  });
  test("cost of a turn still running is counted, a log without usage is empty", () => {
    seq = 0;
    expect(foldUsage([cost(0.3)]).cost).toBeCloseTo(0.3);
    expect(foldUsage([]).cost).toBe(0);
    expect(foldUsage([ev("turn_end", { stopReason: "end_turn", usage: null })]).entries).toHaveLength(1);
  });
});

describe("groupUsage", () => {
  const src = (id: string, taskId: string | undefined, createdBy: string, entries: { ts: number; by?: string; cost: number }[]) => ({ id, title: id, taskId, createdBy, entries: entries.map((e) => ({ ...e, tokens: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, total: 2 } })) });
  const W = 7 * 24 * 3600 * 1000;
  const sources = [src("s1", "t1", "u1", [{ ts: T0, by: "u1", cost: 1 }, { ts: T0 + W, by: "u2", cost: 2 }]), src("s2", "t1", "u2", [{ ts: T0, cost: 0.5 }]), src("s3", undefined, "u1", [{ ts: T0, by: "u1", cost: 4 }])];
  test("by session, task, person and week", () => {
    expect(groupUsage(sources, "session").map((r) => [r.key, r.cost])).toEqual([["s3", 4], ["s1", 3], ["s2", 0.5]]);
    expect(groupUsage(sources, "task").map((r) => [r.key, r.cost])).toEqual([["", 4], ["t1", 3.5]]);
    expect(groupUsage(sources, "person").map((r) => [r.key, r.cost])).toEqual([["u1", 5], ["u2", 2.5]]); // s2 has no prompt author: its starter u2
    expect(groupUsage(sources, "week").map((r) => [Number(r.key) === weekStart(T0) ? "this" : "next", r.cost])).toEqual([["next", 2], ["this", 5.5]]);
  });
  test("since drops older turns", () => {
    expect(groupUsage(sources, "session", T0 + 1).map((r) => r.key)).toEqual(["s1"]);
  });
  test("weeks start on Monday 00:00 UTC", () => {
    expect(weekStart(Date.UTC(2026, 11, 20, 23, 59))).toBe(Date.UTC(2026, 11, 14));
    expect(weekStart(Date.UTC(2026, 11, 21, 0, 0))).toBe(Date.UTC(2026, 11, 21));
  });
});

describe("budgetState", () => {
  test("off without a limit, warns at the threshold, reached at the limit", () => {
    expect(budgetState(5, 0)).toBe("off");
    expect(budgetState(0.79, 1)).toBe("ok");
    expect(budgetState(0.8, 1)).toBe("warn");
    expect(budgetState(1, 1)).toBe("reached");
    expect(budgetState(0.5, 1, 40)).toBe("warn");
  });
});
