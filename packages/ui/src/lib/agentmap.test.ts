import type { SessionEvent } from "@maalem/protocol";
import { describe, expect, it } from "vitest";
import { agentRuns, fmtDuration } from "./agentmap";
import { buildTranscript } from "./transcript";

const ev = (seq: number, ts: number, data: unknown) => ({ seq, ts, kind: "update", data }) as SessionEvent;
const call = (id: string, name: string, input: unknown, parent?: string) => ({ sessionUpdate: "tool_call", toolCallId: id, title: name, kind: "other", rawInput: input, _meta: { claudeCode: { toolName: name, ...(parent ? { parentToolUseId: parent } : {}) } } });

describe("agent map, neutral fields (what the daemon records now)", () => {
  const neutral = (id: string, name: string, parent?: string) => ({ sessionUpdate: "tool_call", toolCallId: id, title: name, kind: "other", toolName: name, ...(parent ? { parentToolCallId: parent } : {}) });
  it("nests and hides chatter the same way as the legacy convention", () => {
    const items = buildTranscript([
      ev(1, 1000, neutral("a1", "Agent")),
      ev(2, 2000, neutral("r1", "Read", "a1")),
      ev(3, 3000, { sessionUpdate: "agent_message_chunk", content: { text: "inner" }, parentToolCallId: "a1" }),
    ]);
    const tools = items.filter((i) => i.kind === "tool");
    expect(tools).toHaveLength(1);
    expect(tools[0]).toMatchObject({ name: "Agent", children: [{ name: "Read" }] });
    expect(items.some((i) => i.kind === "agent")).toBe(false);
  });
});

describe("agent map", () => {
  const events = [
    ev(1, 1000, call("a1", "Agent", { description: "Read docs", subagent_type: "Explore" })),
    ev(2, 2000, call("r1", "Read", { file_path: "/x" }, "a1")),
    ev(3, 3000, { sessionUpdate: "agent_message_chunk", content: { text: "inner chatter" }, _meta: { claudeCode: { parentToolUseId: "a1" } } }),
    ev(4, 5000, { sessionUpdate: "tool_call_update", toolCallId: "a1", status: "completed" }),
    ev(5, 6000, call("a2", "Agent", { description: "Second" })),
  ];
  it("nests the subagent's calls under it and keeps its chatter out of the conversation", () => {
    const items = buildTranscript(events);
    expect(items.filter((i) => i.kind === "tool")).toHaveLength(2);
    expect(items.some((i) => i.kind === "agent")).toBe(false);
  });
  it("lists the runs with status, duration and call count", () => {
    const runs = agentRuns(buildTranscript(events), 9000);
    expect(runs.map((r) => [r.title, r.type, r.status, r.seconds, r.calls])).toEqual([
      ["Read docs", "Explore", "done", 4, 1],
      ["Second", undefined, "running", 3, 0],
    ]);
  });
  it("formats durations", () => {
    expect(fmtDuration(48)).toBe("48 s");
    expect(fmtDuration(125)).toBe("2 min 5 s");
    expect(fmtDuration(120)).toBe("2 min");
  });
});

describe("runtime notices", () => {
  it("turns the Remote Control message into a notice, not agent text", () => {
    const items = buildTranscript([ev(1, 0, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "\n\n> **Remote Control connected:** go to https://claude.ai/code/session_x\n> Run /remote-control off.\n" } })]);
    expect(items).toMatchObject([{ kind: "notice", title: "Remote Control connecté", url: "https://claude.ai/code/session_x" }]);
  });
});
