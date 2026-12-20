import { describe, expect, test } from "bun:test";
import type { SessionEvent } from "@maalem/protocol";
import { reactionsTo } from "./reactions.js";

const ev = (kind: string, data: unknown = {}): SessionEvent => ({ seq: 1, ts: 1, kind, data });
const update = (data: object) => ev("update", data);

describe("reactionsTo", () => {
  test("a turn ending refreshes the diff, checks the budgets and runs the checks", () => {
    expect(reactionsTo(ev("turn_end", { usage: null, quota: null }))).toEqual([{ do: "refresh_diff", delay: 400 }, { do: "check_budgets" }, { do: "run_checks" }]);
  });
  test("a file the agent wrote refreshes the diff only", () => {
    expect(reactionsTo(ev("fs_write", { path: "/w/a" }))).toEqual([{ do: "refresh_diff", delay: 400 }]);
  });
  test("queue events refresh the session list (the summary shows the queue length)", () => {
    for (const k of ["prompt_queued", "prompt_dequeued", "prompt_queue_moved"]) expect(reactionsTo(ev(k))).toEqual([{ do: "refresh_sessions" }]);
  });
  test("a usage update checks the budgets and nothing else", () => {
    expect(reactionsTo(update({ sessionUpdate: "usage_update", used: 1, size: 2 }))).toEqual([{ do: "check_budgets" }]);
  });
  test("a finished tool call refreshes the diff, later than a write", () => {
    expect(reactionsTo(update({ sessionUpdate: "tool_call_update", status: "completed" }))).toEqual([{ do: "refresh_diff", delay: 800 }]);
    expect(reactionsTo(update({ sessionUpdate: "tool_call_update", status: "in_progress" }))).toEqual([]);
  });
  test("chat chunks and states cause nothing", () => {
    expect(reactionsTo(update({ sessionUpdate: "agent_message_chunk" }))).toEqual([]);
    expect(reactionsTo(ev("state", { state: "idle" }))).toEqual([]);
    expect(reactionsTo(ev("user_prompt", { text: "x" }))).toEqual([]);
  });
  test("odd payloads are ignored, not thrown on", () => {
    expect(reactionsTo({ seq: 1, ts: 1, kind: "update", data: null })).toEqual([]);
    expect(reactionsTo({ seq: 1, ts: 1, kind: "update", data: "x" })).toEqual([]);
  });
});
