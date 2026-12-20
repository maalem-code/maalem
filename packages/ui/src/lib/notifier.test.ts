import { describe, expect, test } from "vitest";
import type { AttentionItem } from "./attention";
import { createNotifier, type NotifyContext } from "./notifier";

const item = (sessionId: string, kind: AttentionItem["kind"] = "approval", since = 1): AttentionItem => ({ sessionId, kind, since, title: sessionId }) as AttentionItem;
const ctx = (o: Partial<NotifyContext> = {}): NotifyContext => ({ enabled: true, focused: false, selectedId: null, supported: true, ...o });
const clock = () => {
  let t = 1000;
  return { now: () => t, advance: (ms: number) => void (t += ms) };
};

describe("createNotifier", () => {
  test("what is already waiting when the page connects is not news", () => {
    const c = clock();
    const n = createNotifier(c.now);
    expect(n.pick([item("a")], ctx())).toEqual([]);
    c.advance(5000);
    expect(n.pick([item("a")], ctx())).toEqual([]); // still the same item: it was swallowed, not postponed
    expect(n.pick([item("a"), item("b")], ctx()).map((i) => i.sessionId)).toEqual(["b"]);
  });
  test("each item is notified once", () => {
    const c = clock();
    const n = createNotifier(c.now);
    c.advance(5000);
    expect(n.pick([item("a")], ctx())).toHaveLength(1);
    expect(n.pick([item("a")], ctx())).toHaveLength(0);
  });
  test("an item that was resolved and comes back (new `since`) is news again; the same key returning after it left too", () => {
    const c = clock();
    const n = createNotifier(c.now);
    c.advance(5000);
    n.pick([item("a")], ctx());
    n.pick([], ctx()); // resolved
    expect(n.pick([item("a")], ctx())).toHaveLength(1);
    expect(n.pick([item("a", "approval", 2)], ctx())).toHaveLength(1);
  });
  test("a reconnect starts a quiet period again", () => {
    const c = clock();
    const n = createNotifier(c.now);
    c.advance(5000);
    n.quiet();
    expect(n.pick([item("a")], ctx())).toEqual([]);
  });
  test("nothing is shown when notifications are off or unsupported, and it is not shown later when they are turned on", () => {
    const c = clock();
    const n = createNotifier(c.now);
    c.advance(5000);
    expect(n.pick([item("a")], ctx({ enabled: false }))).toEqual([]);
    expect(n.pick([item("a"), item("b")], ctx({ supported: false }))).toEqual([]);
    expect(n.pick([item("a"), item("b")], ctx())).toEqual([]);
  });
  test("not for the session being looked at, but yes when the page is in the background", () => {
    const c = clock();
    const n = createNotifier(c.now);
    c.advance(5000);
    expect(n.pick([item("a")], ctx({ focused: true, selectedId: "a" }))).toEqual([]);
    expect(n.pick([item("b")], ctx({ focused: true, selectedId: "a" }))).toHaveLength(1);
    expect(n.pick([item("c")], ctx({ focused: false, selectedId: "c" }))).toHaveLength(1);
  });
});
