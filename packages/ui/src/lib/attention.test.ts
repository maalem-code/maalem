import type { HandoffInfo, SessionSummary } from "@maalem/protocol";
import { describe, expect, test } from "vitest";
import { attentionItems } from "./attention";

const sess = (o: Partial<SessionSummary> & { id: string }): SessionSummary => ({ title: o.id, state: "idle", agent: "a", mounts: [], cwd: "", createdAt: 1, pendingApprovals: 0, queued: 0, inboxPending: 0, lastSeq: 0, resumable: false, ...o });
const ho = (o: Partial<HandoffInfo>): HandoffInfo => ({ id: "h", taskId: "t", kind: "message", from: "s1", text: "", summary: "", status: "pending", createdAt: 5, ...o });
const base = { handoffs: [] as HandoffInfo[], lastTurnEnd: {} as Record<string, number>, seenAt: {} as Record<string, number>, lastVisit: 100 };

describe("attentionItems", () => {
  test("nothing waits on the human when sessions are working or seen", () => {
    expect(attentionItems({ ...base, sessions: [sess({ id: "a", state: "working" }), sess({ id: "b" })], lastTurnEnd: { b: 50 } })).toEqual([]);
  });
  test("an approval, an error, a handoff and an unseen end of turn, most urgent first", () => {
    const items = attentionItems({
      ...base,
      sessions: [sess({ id: "done" }), sess({ id: "ho" }), sess({ id: "err", state: "failed" }), sess({ id: "ap", state: "waiting-approval", pendingApprovals: 2 })],
      handoffs: [ho({ from: "ho" })],
      lastTurnEnd: { done: 200 },
    });
    expect(items.map((i) => [i.sessionId, i.kind])).toEqual([["ap", "approval"], ["err", "error"], ["ho", "handoff"], ["done", "done"]]);
    expect(items[0]!.count).toBe(2);
  });
  test("one item per session, the most urgent reason wins", () => {
    const items = attentionItems({ ...base, sessions: [sess({ id: "a", state: "waiting-approval", pendingApprovals: 1 })], handoffs: [ho({ from: "a" })], lastTurnEnd: { a: 300 } });
    expect(items).toHaveLength(1);
    expect(items[0]!.kind).toBe("approval");
  });
  test("looking at a session clears 'done'; a later turn brings it back", () => {
    const s = [sess({ id: "a" })];
    expect(attentionItems({ ...base, sessions: s, lastTurnEnd: { a: 200 }, seenAt: { a: 250 } })).toEqual([]);
    expect(attentionItems({ ...base, sessions: s, lastTurnEnd: { a: 300 }, seenAt: { a: 250 } })).toHaveLength(1);
  });
  test("a session never looked at falls back to the last visit of the window", () => {
    const s = [sess({ id: "a" })];
    expect(attentionItems({ ...base, sessions: s, lastTurnEnd: { a: 99 } })).toEqual([]);
    expect(attentionItems({ ...base, sessions: s, lastTurnEnd: { a: 101 } })).toHaveLength(1);
  });
  test("decided handoffs and closed sessions do not count", () => {
    expect(attentionItems({ ...base, sessions: [sess({ id: "a" }), sess({ id: "c", state: "closed", pendingApprovals: 1 })], handoffs: [ho({ from: "a", status: "approved" })] })).toEqual([]);
  });
});
