import { describe, expect, test } from "bun:test";
import type { SessionEvent } from "@maalem/protocol";
import { digestSession } from "./digest.js";

const ev = (seq: number, kind: string, data: unknown): SessionEvent => ({ seq, ts: seq, kind, data });
const chunk = (seq: number, text: string, extra = {}) => ev(seq, "update", { sessionUpdate: "agent_message_chunk", content: { type: "text", text }, ...extra });

describe("digestSession", () => {
  test("title, first request and the last exchanges, with streamed chunks joined", () => {
    const d = digestSession("Login", [
      ev(1, "user_prompt", { text: "Add a login endpoint" }),
      chunk(2, "Done: "), chunk(3, "POST /login"),
      ev(4, "update", { sessionUpdate: "tool_call", toolCallId: "t" }),
      chunk(5, "Tests pass."),
      ev(6, "user_prompt", { text: "Thanks" }),
    ]);
    expect(d).toBe(["Title: Login", "First request: Add a login endpoint", "Last exchanges:", "Person: Add a login endpoint", "Agent: Done: POST /login", "Agent: Tests pass.", "Person: Thanks"].join("\n"));
  });
  test("keeps only the last exchanges, skips subagent chatter and empty sessions", () => {
    const many = Array.from({ length: 10 }, (_, i) => ev(i, "user_prompt", { text: `q${i}` }));
    expect(digestSession("T", many).split("\n").filter((l) => l.startsWith("Person:")).map((l) => l.slice(8))).toEqual(["q4", "q5", "q6", "q7", "q8", "q9"]);
    expect(digestSession("T", [ev(1, "user_prompt", { text: "x" }), chunk(2, "sub", { _meta: { claudeCode: { parentToolUseId: "p" } } })])).not.toContain("sub");
    expect(digestSession("", [])).toBe("Title: (untitled)\nLast exchanges:");
  });
  test("an adopted session tells what was said before it came here", () => {
    const d = digestSession("T", [ev(1, "imported", { entries: [ev(1, "user_prompt", { text: "before" })], earlier: 0 }), ev(2, "user_prompt", { text: "after" })]);
    expect(d).toBe("Title: T\nFirst request: before\nLast exchanges:\nPerson: before\nPerson: after");
  });
  test("what was written in the Claude app is the person's too", () => {
    const d = digestSession("T", [chunk(1, "Done."), ev(2, "update", { sessionUpdate: "user_message_chunk", content: { type: "text", text: "commit" } }), chunk(3, "Committed.")]);
    expect(d).toBe("Title: T\nFirst request: commit\nLast exchanges:\nAgent: Done.\nPerson: commit\nAgent: Committed.");
  });
});
