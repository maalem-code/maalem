import { describe, expect, test } from "bun:test";
import { foldSessionFacts } from "./sessionfacts.js";

let seq = 0;
const ev = (kind: string, data: unknown) => ({ seq: ++seq, ts: seq, kind, data });

describe("foldSessionFacts", () => {
  test("an empty log says nothing", () => {
    expect(foldSessionFacts([])).toEqual({});
  });
  test("the latest event of each fact wins", () => {
    const f = foldSessionFacts([
      ev("session_created", { acpSessionId: "a1" }), ev("mode", { mode: "default" }), ev("titled", { title: "first", source: "prompt" }), ev("state", { state: "idle" }),
      ev("mode", { mode: "plan" }), ev("titled", { title: "agent title", source: "agent" }), ev("state", { state: "working" }), ev("session_created", { acpSessionId: "a2" }),
    ]);
    expect(f).toEqual({ title: "agent title", mode: "plan", acpSessionId: "a2", state: "working" });
  });
  test("a person's rename counts as a title, in order with the others", () => {
    expect(foldSessionFacts([ev("titled", { title: "first", source: "prompt" }), ev("renamed", { from: "first", to: "mine", by: "u" })]).title).toBe("mine");
    expect(foldSessionFacts([ev("renamed", { from: "x", to: "mine", by: "u" }), ev("titled", { title: "later", source: "agent" })]).title).toBe("later");
  });
  test("an undefined mode does not erase the known one", () => {
    expect(foldSessionFacts([ev("mode", { mode: "plan" }), ev("mode", {})]).mode).toBe("plan");
  });
  test("odd payloads and unknown kinds are skipped", () => {
    expect(foldSessionFacts([ev("titled", null), ev("mode", "x"), ev("state", { state: 3 }), ev("session_created", {}), ev("whatever", { title: "t" })])).toEqual({});
  });
});
