import { describe, expect, test } from "vitest";

describe("interruptedNote", () => {
  test("a daemon stop is a warning with a way to continue, anything else stays an error", async () => {
    const { interruptedNote } = await import("./transcript");
    const a = interruptedNote("k", "daemon shutdown during a turn");
    expect(a.tone).toBe("warn");
    expect(a.action).toBe("continue");
    expect(a.text).not.toContain("daemon shutdown");
    const b = interruptedNote("k", "boom");
    expect(b.tone).toBe("error");
    expect(b.action).toBeUndefined();
  });
});

import type { SessionEvent } from "@maalem/protocol";
import { buildTranscript } from "./transcript";

let n = 0;
const ev = (kind: string, data: unknown, ts = 1000 + n): SessionEvent => ({ seq: ++n, ts, kind, data } as SessionEvent);
const upd = (data: Record<string, unknown>, ts?: number) => ev("update", data, ts);
const chunk = (text: string, kind = "agent_message_chunk") => upd({ sessionUpdate: kind, content: { text } });

describe("buildTranscript", () => {
  test("a prompt then streamed chunks become one user item and one agent item", () => {
    const items = buildTranscript([ev("user_prompt", { text: "hi", by: "ana" }), chunk("Hel"), chunk("lo")]);
    expect(items.map((i) => i.kind)).toEqual(["user", "agent"]);
    expect(items[0]).toMatchObject({ text: "hi", by: "ana" });
    expect(items[1]).toMatchObject({ text: "Hello" });
  });
  test("thoughts and answers do not merge, and a tool call splits the stream", () => {
    const items = buildTranscript([chunk("think", "agent_thought_chunk"), chunk("A"), upd({ sessionUpdate: "tool_call", toolCallId: "t1", title: "Read" }), chunk("B")]);
    expect(items.map((i) => i.kind)).toEqual(["thought", "agent", "tool", "agent"]);
  });
  test("tool updates merge into the row, keep diffs by path, strip code fences and stamp the end", () => {
    const items = buildTranscript([
      upd({ sessionUpdate: "tool_call", toolCallId: "t1", title: "Edit", kind: "edit", rawInput: { file: "a" } }, 10),
      upd({ sessionUpdate: "tool_call_update", toolCallId: "t1", status: "completed", content: [{ type: "diff", path: "a.ts", oldText: null, newText: "x" }, { type: "content", content: { text: "```\nok\n```" } }] }, 20),
      upd({ sessionUpdate: "tool_call_update", toolCallId: "t1", content: [{ type: "diff", path: "a.ts", oldText: "x", newText: "y" }] }, 30),
      upd({ sessionUpdate: "tool_call_update", toolCallId: "unknown", status: "completed" }),
    ]);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: "tool", title: "Edit", toolKind: "edit", status: "completed", output: "ok", startedAt: 10, endedAt: 20, input: { file: "a" } });
    expect((items[0] as { diffs: unknown[] }).diffs).toEqual([{ path: "a.ts", oldText: "x", newText: "y" }]);
  });
  test("a subagent's calls nest under its parent, and its own prose is hidden", () => {
    const items = buildTranscript([
      upd({ sessionUpdate: "tool_call", toolCallId: "p", title: "Task", toolName: "Task" }),
      upd({ sessionUpdate: "tool_call", toolCallId: "c", title: "Grep", parentToolCallId: "p" }),
      upd({ sessionUpdate: "agent_message_chunk", content: { text: "inner" }, parentToolCallId: "p" }),
    ]);
    expect(items).toHaveLength(1);
    expect((items[0] as { children: { id: string }[] }).children.map((c) => c.id)).toEqual(["c"]);
  });
  test("permissions are resolved by their later event", () => {
    const items = buildTranscript([
      ev("permission", { id: "q", toolCall: { title: "Run rm", kind: "execute" }, options: [{ optionId: "allow", name: "Allow", kind: "allow_once" }] }),
      ev("permission_resolved", { id: "q", optionId: "allow", reason: "rule" }),
    ]);
    expect(items[0]).toMatchObject({ kind: "permission", title: "Run rm", resolved: true, chosen: "allow", reason: "rule" });
  });
  test("a normal end of turn is silent, another stop reason is a note, errors are red", () => {
    const items = buildTranscript([ev("turn_end", { stopReason: "end_turn" }), ev("turn_end", { stopReason: "max_tokens" }), ev("error", { message: "boom" })]);
    expect(items).toHaveLength(2);
    expect(items[1]).toMatchObject({ kind: "note", text: "boom", tone: "error" });
  });
  test("the Remote Control banner becomes a notice with its link; plans are kept", () => {
    const items = buildTranscript([chunk("Remote Control connected: https://example.com/x"), upd({ sessionUpdate: "plan", entries: [{ content: "a", status: "pending" }] })]);
    expect(items[0]).toMatchObject({ kind: "notice", url: "https://example.com/x" });
    expect(items[1]).toMatchObject({ kind: "plan" });
  });
  test("unknown kinds and empty logs are harmless", () => {
    expect(buildTranscript([])).toEqual([]);
    expect(buildTranscript([ev("something_new", { a: 1 })])).toEqual([]);
  });

  test("an agent that asks to be signed in again offers its logins, then the login's steps follow", () => {
    const items = buildTranscript([
      ev("error", { message: "Authentication required" }),
      ev("auth_required", { methods: [{ id: "claude-ai-login", name: "Claude Subscription" }, { bad: true }] }),
      ev("auth_login", { method: "claude-ai-login", state: "started", by: "u1" }),
      ev("auth_login", { method: "claude-ai-login", state: "output", text: "Opening browser…" }),
      ev("auth_login", { method: "claude-ai-login", state: "failed", text: "exit code 1" }),
    ]);
    const notes = items.filter((i) => i.kind === "note") as Extract<(typeof items)[number], { kind: "note" }>[];
    expect(notes[1]).toMatchObject({ action: "login", tone: "warn", logins: [{ id: "claude-ai-login", name: "Claude Subscription" }] });
    expect(notes.slice(2).map((n) => n.login)).toEqual(["started", "output", "failed"]);
    expect(notes[3]!.text).toBe("Opening browser…");
    expect(notes[4]).toMatchObject({ tone: "error" });
  });
});

describe("context_lost", () => {
  const lost = () => ev("context_lost", { message: "gone", previous: "x" });
  test("says nothing when there was nothing to lose, and does otherwise", () => {
    expect(buildTranscript([lost()])).toEqual([]);
    expect(buildTranscript([ev("user_prompt", { text: "hi" }), lost()]).map((i) => i.kind)).toEqual(["user", "note"]);
    expect(buildTranscript([ev("adopted", { agent: "a", externalId: "x" }), lost()]).map((i) => i.kind)).toEqual(["note"]);
  });
});

test("an imported conversation is read before what happens here, with keys of its own", () => {
  const entries = [{ seq: 1, ts: 1, kind: "user_prompt", data: { text: "before" } }] as SessionEvent[];
  const items = buildTranscript([ev("adopted", {}), ev("imported", { entries, earlier: 3 }), { ...ev("user_prompt", { text: "after" }), seq: 1 }]);
  expect(items.map((i) => i.kind)).toEqual(["note", "user", "note", "user"]);
  expect(new Set(items.map((i) => i.key)).size).toBe(4);
});

test("what the person wrote in the Claude app is shown as theirs, between the agent's words", () => {
  const chunk = (sessionUpdate: string, content: unknown, messageId?: string) => ev("update", { sessionUpdate, content, messageId });
  const items = buildTranscript([
    chunk("agent_message_chunk", { type: "text", text: "Done." }),
    chunk("user_message_chunk", { type: "text", text: "commit and push" }, "a"),
    chunk("user_message_chunk", { type: "image", data: "" }, "b"),
    chunk("agent_message_chunk", { type: "text", text: "Pushed." }),
    chunk("user_message_chunk", { type: "text", text: "thanks" }, "c"),
  ]);
  expect(items.map((i) => [i.kind, (i as { text: string }).text.replace(/\n.*/, " +")])).toEqual([["agent", "Done."], ["user", "commit and push +"], ["agent", "Pushed."], ["user", "thanks"]]);
});

test("restarts with nothing said between them leave one line each", () => {
  const restart = () => [ev("session_resumed", {}), ev("update", { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Remote Control connected: https://claude.ai/code/x" } })];
  const items = buildTranscript([ev("user_prompt", { text: "go" }), ...restart(), ...restart(), ...restart(), ev("user_prompt", { text: "again" }), ...restart()]);
  expect(items.map((i) => i.kind)).toEqual(["user", "note", "notice", "user", "note", "notice"]);
});

describe("turn changes", () => {
  test("is a card of its own that keeps its entry's seq", () => {
    const parts = [{ mount: "api", from: "a", to: "b", files: [{ path: "x.ts", status: "M" as const, adds: 1, dels: 0 }] }];
    const items = buildTranscript([{ seq: 7, ts: 0, kind: "turn_changes", data: { parts, outside: true } }]);
    expect(items).toMatchObject([{ kind: "changes", seq: 7, outside: true, parts }]);
  });
});
