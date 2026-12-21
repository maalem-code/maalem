import { describe, expect, test } from "bun:test";
import type { ServerMessage, SessionEvent } from "@maalem/protocol";
import { Bus, projector, reactor } from "./bus.js";

const ev = (kind: string, data: unknown = {}): SessionEvent => ({ seq: 1, ts: 0, kind, data }) as unknown as SessionEvent;

describe("bus", () => {
  test("a failing subscriber does not stop the others", () => {
    const errors: unknown[] = [];
    const bus = new Bus((e) => errors.push(e));
    const seen: string[] = [];
    bus.subscribe(() => {
      throw new Error("boom");
    });
    bus.subscribe((e) => seen.push(e.type));
    bus.publish({ type: "session_state", session: "s" });
    expect(seen).toEqual(["session_state"]);
    expect(errors.length).toBe(1);
  });
  test("unsubscribe stops delivery", () => {
    const bus = new Bus();
    let n = 0;
    const off = bus.subscribe(() => n++);
    bus.publish({ type: "session_title", session: "s" });
    off();
    bus.publish({ type: "session_title", session: "s" });
    expect(n).toBe(1);
  });
  test("the projector sends events and resends the list when a summary changes", () => {
    const out: ServerMessage[] = [];
    const p = projector({ broadcast: (m) => out.push(m), listSessions: () => [] });
    p({ type: "session_event", session: "s", ev: ev("user_prompt") });
    expect(out.map((m) => m.t)).toEqual(["event"]);
    p({ type: "session_event", session: "s", ev: ev("prompt_queued") });
    expect(out.map((m) => m.t)).toEqual(["event", "event", "sessions"]);
    p({ type: "session_state", session: "s" });
    p({ type: "session_title", session: "s" });
    expect(out.filter((m) => m.t === "sessions").length).toBe(3);
  });
  test("the reactor runs the reactions of an event, not the session list refresh, and ignores state changes", () => {
    const ran: string[] = [];
    const r = reactor((sid, x) => ran.push(`${sid}:${x.do}`));
    r({ type: "session_state", session: "s" });
    r({ type: "session_event", session: "s", ev: ev("prompt_queued") });
    expect(ran).toEqual([]);
    r({ type: "session_event", session: "s", ev: ev("turn_end") });
    expect(ran).toEqual(["s:refresh_diff", "s:check_budgets", "s:run_checks"]);
  });
});
