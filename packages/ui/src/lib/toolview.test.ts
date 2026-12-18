import { describe, expect, it } from "vitest";
import { buildTranscript } from "./transcript";
import { setLocale } from "@/i18n";
import { compactDiff, groupSummary, groupTools, relativize, toolLabel, type ToolItem } from "./toolview";

const tool = (o: Partial<ToolItem>): ToolItem => ({ kind: "tool", key: "1", title: "", toolKind: "other", status: "completed", diffs: [], children: [], startedAt: 0, ...o });

describe("toolLabel", () => {
  it("shows the command for execute", () => expect(toolLabel(tool({ toolKind: "execute", title: "Terminal", input: { command: "ls -la\nsecond" } }), [])).toEqual({ verb: "Commande", target: "ls -la" }));
  it("shows a path relative to the worktree", () => expect(toolLabel(tool({ toolKind: "read", title: "Read", path: "/w/wt/src/a.ts" }), ["/w/wt"])).toEqual({ verb: "Lecture", target: "src/a.ts" }));
  it("uses the diff path for edits", () => expect(toolLabel(tool({ toolKind: "edit", diffs: [{ path: "/w/wt/b.ts", oldText: "", newText: "x" }] }), ["/w/wt"]).target).toBe("b.ts"));
  it("falls back to the title", () => expect(toolLabel(tool({ title: "mcp__x__peers", name: "mcp__x__peers" }), [])).toEqual({ verb: "", target: "mcp__x__peers" }));
});

describe("relativize", () => {
  it("only strips real prefixes", () => {
    expect(relativize("/w/wt2/a", ["/w/wt"])).toBe("/w/wt2/a");
    expect(relativize("/w/wt/a", ["/w/wt/"])).toBe("a");
  });
});

describe("groups", () => {
  it("groups consecutive tools and summarises them", () => {
    const tools = [tool({ toolKind: "read", key: "1" }), tool({ toolKind: "read", key: "2" }), tool({ toolKind: "execute", key: "3" })];
    expect(groupSummary(tools)).toBe("2 lectures, 1 commande");
    const blocks = groupTools([{ kind: "user", key: "0", text: "hi" }, ...tools, { kind: "agent", key: "9", text: "done", ts: 0 }]);
    expect(blocks.map((b) => b.kind)).toEqual(["item", "tools", "item"]);
    expect((blocks[1] as { tools: unknown[] }).tools).toHaveLength(3);
  });
});

describe("compactDiff", () => {
  it("keeps context around changes and marks the gap", () => {
    const a = Array.from({ length: 12 }, (_, i) => `l${i}`).join("\n");
    const b = a.replace("l1\n", "L1\n").replace("l10", "L10");
    const rows = compactDiff(a, b, 1).map((r) => (r.type === "gap" ? "…" : ({ ctx: " ", add: "+", del: "-" })[r.type] + r.text));
    expect(rows).toEqual([" l0", "-l1", "+L1", " l2", "…", " l9", "-l10", "+L10", " l11"]);
  });
});

describe("buildTranscript tools", () => {
  it("merges input, output and diffs from updates, and hides a normal end of turn", () => {
    const ev = (seq: number, kind: string, data: unknown) => ({ seq, ts: 0, kind, data }) as never;
    const items = buildTranscript([
      ev(1, "update", { sessionUpdate: "tool_call", toolCallId: "t", title: "Terminal", kind: "execute", status: "pending", content: [], rawInput: {}, name: "Bash" }),
      ev(2, "update", { sessionUpdate: "tool_call_update", toolCallId: "t", title: "ls", rawInput: { command: "ls" }, status: "in_progress" }),
      ev(3, "update", { sessionUpdate: "tool_call_update", toolCallId: "t", status: "completed", content: [{ type: "content", content: { type: "text", text: "```console\na\nb\n```" } }] }),
      ev(4, "update", { sessionUpdate: "tool_call", toolCallId: "e", title: "Edit", kind: "edit", status: "completed", content: [{ type: "diff", path: "/x/a.ts", oldText: "a", newText: "b" }], locations: [{ path: "/x/a.ts" }] }),
      ev(5, "turn_end", { stopReason: "end_turn" }),
    ]);
    expect(items).toHaveLength(2);
    const [t, e] = items as ToolItem[];
    expect(t).toMatchObject({ title: "ls", status: "completed", name: "Bash", input: { command: "ls" }, output: "a\nb" });
    expect(e!.diffs).toEqual([{ path: "/x/a.ts", oldText: "a", newText: "b" }]);
    expect(e!.path).toBe("/x/a.ts");
  });
});

describe("English", () => {
  it("summarises and labels in English with plurals", () => {
    setLocale("en");
    try {
      const tools = [tool({ toolKind: "read", key: "1" }), tool({ toolKind: "read", key: "2" }), tool({ toolKind: "execute", key: "3" })];
      expect(groupSummary(tools)).toBe("2 reads, 1 command");
      expect(toolLabel(tool({ toolKind: "read", title: "Read", path: "/a/b.ts" }), []).verb).toBe("Read");
    } finally {
      setLocale("fr");
    }
  });
});
