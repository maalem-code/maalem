import { describe, expect, test } from "vitest";
import type { SessionEvent } from "@maalem/protocol";
import { createSessionLog } from "./sessionlog";
import { createSeen, type KeyValueStore } from "./seen";

const ev = (seq: number, kind = "update", ts = seq * 10): SessionEvent => ({ seq, ts, kind, data: {} });

describe("createSessionLog", () => {
  test("keeps events in order and moves the cursor", () => {
    const l = createSessionLog();
    expect(l.add("a", ev(1))).toBe(true);
    expect(l.add("a", ev(2))).toBe(true);
    expect(l.events.a!.map((e) => e.seq)).toEqual([1, 2]);
    expect(l.cursors.a).toBe(2);
  });
  test("an event at or below the cursor is ignored (live and replay overlap)", () => {
    const l = createSessionLog();
    l.add("a", ev(1));
    l.add("a", ev(2));
    expect(l.add("a", ev(2))).toBe(false);
    expect(l.add("a", ev(1))).toBe(false);
    expect(l.events.a).toHaveLength(2);
  });
  test("cursors are per session", () => {
    const l = createSessionLog();
    l.add("a", ev(5));
    expect(l.add("b", ev(1))).toBe(true);
    expect(l.cursors).toEqual({ a: 5, b: 1 });
  });
  test("a replay adds only what is new, in one batch, and moves the cursor to the last", () => {
    const l = createSessionLog();
    l.add("a", ev(1));
    expect(l.replay("a", [ev(1), ev(2), ev(3)])).toBe(2);
    expect(l.events.a!.map((e) => e.seq)).toEqual([1, 2, 3]);
    expect(l.cursors.a).toBe(3);
    expect(l.replay("a", [ev(2), ev(3)])).toBe(0);
  });
  test("a first load in several messages says how far it is, until the last", () => {
    const l = createSessionLog();
    l.replay("a", [ev(1), ev(2)], 2);
    expect(l.incoming.a).toEqual({ got: 2, total: 4 });
    l.replay("a", [ev(3)], 1);
    expect(l.incoming.a).toEqual({ got: 3, total: 4 });
    l.replay("a", [ev(4)], 0);
    expect(l.incoming.a).toBeUndefined();
  });
  test("catching up on a session already on screen is not a load", () => {
    const l = createSessionLog();
    l.add("a", ev(1));
    l.replay("a", [ev(2)], 1);
    expect(l.incoming.a).toBeUndefined();
  });
  test("an older conversation left out is asked for once, and put back in its place", () => {
    const l = createSessionLog();
    l.replay("a", [ev(1), ev(5), ev(6)], 0, 5);
    expect(l.conversation("a").map((e) => e.seq)).toEqual([5, 6]);
    expect(l.askEarlier("a")).toBe(5);
    expect(l.askEarlier("a")).toBeUndefined();
    l.earlier("a", [ev(2), ev(3)], 1);
    expect(l.older.a).toEqual({ got: 2, total: 3 });
    l.earlier("a", [ev(4)], 0);
    expect(l.events.a!.map((e) => e.seq)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(l.partial.a).toBeUndefined();
    expect(l.older.a).toBeUndefined();
    expect(l.cursors.a).toBe(6);
  });
  test("a cut connection gives up on the older conversation, which can be asked again", () => {
    const l = createSessionLog();
    l.replay("a", [ev(5)], 0, 5);
    l.askEarlier("a");
    l.giveUpEarlier();
    l.earlier("a", [ev(2)], 0);
    expect(l.events.a!.map((e) => e.seq)).toEqual([5]);
    expect(l.askEarlier("a")).toBe(5);
  });
  test("an empty replay still gives the session an entry only when something arrives", () => {
    const l = createSessionLog();
    expect(l.replay("a", [])).toBe(0);
    expect(l.events.a).toBeUndefined();
  });
  test("a log with holes works: the cursor is the last seq, not a count", () => {
    const l = createSessionLog();
    l.replay("a", [ev(1), ev(4), ev(9)]);
    expect(l.cursors.a).toBe(9);
    expect(l.add("a", ev(10))).toBe(true);
  });
  test("remembers when the last turn ended, live or replayed", () => {
    const l = createSessionLog();
    l.add("a", ev(1, "turn_end", 111));
    expect(l.lastTurnEnd.a).toBe(111);
    l.replay("a", [ev(2, "turn_end", 222), ev(3, "update"), ev(4, "turn_end", 444), ev(5, "update")]);
    expect(l.lastTurnEnd.a).toBe(444);
    l.add("a", ev(6, "update", 999));
    expect(l.lastTurnEnd.a).toBe(444);
  });
});

const memory = (init: Record<string, string> = {}): KeyValueStore & { data: Record<string, string> } => ({
  data: { ...init },
  getItem(k) {
    return this.data[k] ?? null;
  },
  setItem(k, v) {
    this.data[k] = v;
  },
});

describe("createSeen", () => {
  test("starts empty, with the visit at now", () => {
    const s = createSeen(memory(), () => 1000);
    expect(s.seenAt.value).toEqual({});
    expect(s.lastVisit.value).toBe(1000);
  });
  test("markSeen and touchVisit are remembered", () => {
    const m = memory();
    let t = 5;
    const s = createSeen(m, () => t);
    s.markSeen("a");
    t = 9;
    s.touchVisit();
    expect(JSON.parse(m.data["maalem.seenAt"]!)).toEqual({ a: 5 });
    expect(m.data["maalem.lastVisit"]).toBe("9");
    const again = createSeen(m, () => 100);
    expect(again.seenAt.value).toEqual({ a: 5 });
    expect(again.lastVisit.value).toBe(9);
  });
  test("damaged storage falls back to empty", () => {
    const s = createSeen(memory({ "maalem.seenAt": "{not json", "maalem.lastVisit": "x" }), () => 7);
    expect(s.seenAt.value).toEqual({});
    expect(s.lastVisit.value).toBe(7);
  });
});
