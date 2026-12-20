import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createRpc } from "./rpc";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("rpc", () => {
  test("an answer settles the waiter and stops its timer", async () => {
    const rpc = createRpc();
    const p = rpc.expect("k", 1000, "late", () => {});
    expect(rpc.answer("k", "ok")).toBe(true);
    expect(await p).toBe("ok");
    expect(rpc.pending()).toBe(0);
    vi.advanceTimersByTime(5000); // the timer was cleared: nothing else happens
  });
  test("no answer in time settles with the expired value", async () => {
    const rpc = createRpc();
    const p = rpc.expect("k", 1000, { error: "expired" }, () => {});
    vi.advanceTimersByTime(1000);
    expect(await p).toEqual({ error: "expired" });
    expect(rpc.pending()).toBe(0);
  });
  test("an answer nobody waits for (late, or never asked) is ignored", () => {
    const rpc = createRpc();
    expect(rpc.answer("nope", 1)).toBe(false);
  });
  test("the request is sent after the waiter exists, so a synchronous answer is not lost", async () => {
    const rpc = createRpc();
    const p = rpc.expect("k", 1000, "late", () => void rpc.answer("k", "instant"));
    expect(await p).toBe("instant");
  });
  test("a send that throws leaves nothing waiting", async () => {
    const rpc = createRpc();
    expect(() => rpc.expect("k", 1000, "x", () => { throw new Error("socket closed"); })).toThrow("socket closed");
    expect(rpc.pending()).toBe(0);
  });
  test("asking again under a key that still waits expires the first, and the old timer cannot cancel the new one", async () => {
    const rpc = createRpc();
    const first = rpc.expect("same-url", 1000, "first expired", () => {});
    vi.advanceTimersByTime(600);
    const second = rpc.expect("same-url", 1000, "second expired", () => {});
    expect(await first).toBe("first expired");
    vi.advanceTimersByTime(600); // the first timer's moment: it must not touch the second
    expect(rpc.pending()).toBe(1);
    rpc.answer("same-url", "done");
    expect(await second).toBe("done");
  });
  test("keys are independent and ids do not repeat", async () => {
    const rpc = createRpc();
    const a = rpc.expect("a", 1000, "ea", () => {});
    const b = rpc.expect("b", 1000, "eb", () => {});
    rpc.answer("b", "B");
    expect(await b).toBe("B");
    expect(rpc.pending()).toBe(1);
    vi.advanceTimersByTime(1000);
    expect(await a).toBe("ea");
    expect(new Set([rpc.id("c"), rpc.id("c"), rpc.id("s")]).size).toBe(3);
  });
});

describe("rpc default timers", () => {
  test("the defaults expire a request (they must not be setTimeout stored as a method: browsers refuse that)", async () => {
    const rpc = createRpc();
    const p = rpc.expect("k", 10, "late", () => {});
    vi.advanceTimersByTime(10);
    expect(await p).toBe("late");
  });
});
