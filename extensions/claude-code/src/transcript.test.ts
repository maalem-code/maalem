import { afterAll, describe, expect, test } from "bun:test";
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { LiveTranscript } from "./transcript.js";

const root = mkdtempSync(path.join(tmpdir(), "maalem-transcript-"));
afterAll(() => rmSync(root, { recursive: true }));
let n = 0;
const at = "2026-12-01T10:00:00.000Z";
const line = (o: object) => `${JSON.stringify(o)}\n`;
const user = (content: unknown, extra = {}) => line({ type: "user", uuid: `u${++n}`, cwd: "/work/api", gitBranch: "feat/x", timestamp: at, message: { role: "user", content }, ...extra });
const agent = (content: unknown[], extra = {}) => line({ type: "assistant", uuid: `a${++n}`, cwd: "/work/api", timestamp: at, message: { role: "assistant", content }, ...extra });
const file = (name: string, text: string) => { const f = path.join(root, name); writeFileSync(f, text); return f; };
const kinds = (list: { kind: string; data: unknown }[]) => list.map((e) => (e.kind === "user_prompt" ? `user:${(e.data as { text: string }).text}` : (e.data as { sessionUpdate: string }).sessionUpdate));

describe("LiveTranscript", () => {
  test("prompts, answers and tools, without what the runtime adds; compactions do not hide the past", async () => {
    const again = user("first question");
    const f = file("a.jsonl", again + user("<command-name>/clear</command-name>") + user("noise", { isMeta: true })
      + agent([{ type: "text", text: "Looking." }, { type: "tool_use", id: "t1", name: "Bash", input: { command: "ls\npwd", description: "List" } }])
      + user([{ type: "tool_result", tool_use_id: "t1", content: "x".repeat(9000) }]) + agent([{ type: "text", text: "from a helper" }], { isSidechain: true })
      + line({ type: "system", subtype: "compact_boundary", uuid: "c1" }) + user("the summary", { isCompactSummary: true }) + again
      + user("second <system-reminder>secret plumbing</system-reminder>") + line({ type: "custom-title", customTitle: "My work" }));
    const v = await new LiveTranscript(f).read();
    expect(kinds(v.events)).toEqual(["user:first question", "agent_message_chunk", "tool_call", "tool_call_update", "user:second"]);
    expect(v).toMatchObject({ title: "My work", cwd: "/work/api", branch: "feat/x", reset: true, earlier: 0 });
    expect(v.events[2]!.data).toMatchObject({ toolName: "Bash", title: "List", status: "pending" });
    expect(JSON.stringify(v.events[3]).length).toBeLessThan(5000);
  });

  test("a second read gives only what was added, a half-written line waits", async () => {
    const f = file("b.jsonl", user("one"));
    const t = new LiveTranscript(f);
    const first = await t.read();
    const whole = agent([{ type: "text", text: "two é" }]);
    appendFileSync(f, whole.slice(0, 30));
    const half = await t.read(first.cursor);
    expect([half.reset, half.events.length]).toEqual([false, 0]);
    appendFileSync(f, whole.slice(30));
    const more = await t.read(half.cursor);
    expect(more.events.map((e) => (e.data as { content: { text: string } }).content.text)).toEqual(["two é"]);
    expect(more.events[0]!.seq).toBe(2);
  });

  test("a replaced file and a cursor of another life start over", async () => {
    const f = file("c.jsonl", user("a long first version of the conversation"));
    const t = new LiveTranscript(f);
    const { cursor } = await t.read();
    writeFileSync(f, user("new"));
    const v = await t.read(cursor);
    expect([v.reset, kinds(v.events)]).toEqual([true, ["user:new"]]);
    expect((await t.read("gone:12")).reset).toBe(true);
  });

  test("a long conversation starts at its end, and all of it on request", async () => {
    const f = file("d.jsonl", Array.from({ length: 300 }, (_, i) => user(`${i} ${"y".repeat(10_000)}`)).join(""));
    const t = new LiveTranscript(f);
    const end = await t.read();
    expect(end.earlier).toBeGreaterThan(100);
    expect(end.events.at(-1)!.seq).toBe(300);
    expect((await t.read(undefined, true)).events).toHaveLength(300);
  });

  test("of a very long one only the end is held; following it goes on, and the numbers stay the same", async () => {
    const f = file("e.jsonl", Array.from({ length: 2600 }, (_, i) => user(`${i} ${"z".repeat(10_000)}`)).join(""));
    const t = new LiveTranscript(f);
    const all = await t.read(undefined, true);
    expect(all.events.at(-1)!.seq).toBe(2600);
    expect(all.earlier).toBe(all.events[0]!.seq - 1);
    expect(all.events.length).toBeGreaterThan(1000);
    appendFileSync(f, user("one more"));
    const more = await t.read(all.cursor);
    expect([more.reset, more.events.map((e) => e.seq)]).toEqual([false, [2601]]);
    expect((await t.read(`${all.cursor.split(":")[0]}:3`)).reset).toBe(true); // from before what is held
  });
});
