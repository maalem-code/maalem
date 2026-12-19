import { describe, expect, test } from "bun:test";
import { eventAs, foldAudit, isEventKind, sessionFacts } from "./index.js";

const ev = (seq: number, kind: string, data: unknown) => ({ seq, ts: 1_000 * seq, kind, data });

describe("typed events", () => {
  test("isEventKind knows the kinds and nothing inherited", () => {
    expect(isEventKind("turn_end")).toBe(true);
    expect(isEventKind("delivery")).toBe(true);
    expect(isEventKind("brand_new")).toBe(false);
    expect(isEventKind("toString")).toBe(false);
  });

  test("eventAs narrows by kind and refuses a payload that is not an object", () => {
    const e = ev(1, "user_prompt", { text: "hi", by: "u1" });
    expect(eventAs(e, "user_prompt")?.data.text).toBe("hi");
    expect(eventAs(e, "turn_end")).toBeUndefined();
    expect(eventAs(ev(2, "user_prompt", null), "user_prompt")).toBeUndefined();
    expect(eventAs(ev(3, "user_prompt", "text"), "user_prompt")).toBeUndefined();
  });

  test("folds skip entries they do not know and survive empty or odd payloads (older logs)", () => {
    const log = [ev(1, "from_the_future", { x: 1 }), ev(2, "user_prompt", undefined), ev(3, "delivery", "oops"), ev(4, "turn_end", {})];
    expect(foldAudit(log).map((e) => e.code)).toEqual(["prompt.sent", "turn.end"]);
    expect(sessionFacts(log).turns).toBe(1);
  });
});
