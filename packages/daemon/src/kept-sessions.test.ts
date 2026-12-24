import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { AgentProvider } from "@maalem/ext-api";
import type { ExternalSession } from "@maalem/protocol";
import { MIN_FREE } from "./disk.js";
import { KeptSessions, type KeptDeps } from "./kept-sessions.js";

const root = mkdtempSync(path.join(tmpdir(), "maalem-kept-"));
afterAll(() => rmSync(root, { recursive: true }));
let dir = "";
let n = 0;
/** What the fake agent holds: the conversation of each session, by id. */
let agent: Map<string, { text: string; at: number }>;
let calls: string[];
let told: { done: number; total: number }[];
const ext = (id: string, text: string, at: number): ExternalSession => ({ id, cwd: `/work/${id}`, title: text, startedAt: 1, updatedAt: at, size: text.length });
const history: NonNullable<AgentProvider["history"]> = {
  list: async () => [...agent].map(([id, s]) => ext(id, s.text, s.at)),
  prepare: async (id) => id,
  digest: async () => "",
  continueCommand: (id, cwd) => `cd ${cwd} && agent ${id}`,
  keep: async (id, to) => {
    calls.push(id);
    const s = agent.get(id);
    if (s?.text === "breaks") { writeFileSync(path.join(to, "half"), "ha"); throw new Error("the disk said no"); }
    if (!s && !existsSync(path.join(to, "copy"))) throw new Error("no such session");
    if (s) writeFileSync(path.join(to, "copy"), JSON.stringify(s));
    const c = JSON.parse(readFileSync(path.join(to, "copy"), "utf8")) as { text: string; at: number };
    return ext(id, c.text, c.at);
  },
  restore: async (id, from) => { if (!agent.has(id)) agent.set(id, JSON.parse(readFileSync(path.join(from, "copy"), "utf8"))); },
};
const make = (o: Partial<KeptDeps> = {}) => {
  const k: KeptSessions = new KeptSessions({ dir, history: (a) => (a === "fake" ? history : a === "plain" ? { list: history.list, prepare: history.prepare, digest: history.digest } : undefined), repos: () => [], workspaceExists: (id) => id === "w1", goingOn: () => new Map(), changed: () => told.push(k.busy ?? { done: -1, total: -1 }), free: async () => 10 * MIN_FREE, ...o });
  return k;
};
const at = (id: string) => path.join(dir, "fake", id);

beforeEach(() => {
  dir = path.join(root, String(++n), "kept");
  agent = new Map([["a", { text: "first", at: 10 }], ["b", { text: "breaks", at: 20 }], ["c", { text: "third", at: 30 }]]);
  calls = [];
  told = [];
});

describe("KeptSessions", () => {
  test("one that fails stops none of the others and leaves nothing; the progress is told", async () => {
    const k = make();
    expect(await k.keep("fake", [{ id: "a", workspaceId: "w1" }, { id: "b" }, { id: "gone" }, { id: "a" }, { id: "c", workspaceId: "nope" }, { id: "c" }], "root")).toEqual([
      { id: "b", error: "the disk said no" }, { id: "gone", error: "no such session" },
    ]);
    expect(k.list()).toEqual([expect.objectContaining({ id: "c", agent: "fake", keptBy: "root" }), expect.objectContaining({ id: "a", title: "first" })]);
    expect(readdirSync(path.join(dir, "fake")).sort()).toEqual(["a", "c"]);
    expect(told[0]).toEqual({ done: 0, total: 4 });
    expect(told.at(-1)).toEqual({ done: -1, total: -1 }); // over
    expect(statSync(at("a")).mode & 0o077).toBe(0);
  });

  test("ids that are not plain, and unknown agents or workspaces, are refused before anything touches the disk", async () => {
    const k = make();
    const bad = ["..", ".", "../../x", "a/b", "", "x".repeat(101)];
    expect((await k.keep("fake", bad.map((id) => ({ id })), "root")).map((f) => f.error)).toEqual(bad.map(() => "invalid session id"));
    expect(await k.keep("fake", [{ id: "a", workspaceId: "w9" }], "root")).toEqual([{ id: "a", error: "unknown workspace" }]);
    await expect(k.keep("../fake", [{ id: "a" }], "root")).rejects.toThrow("cannot be kept");
    await expect(k.keep("plain", [{ id: "a" }], "root")).rejects.toThrow("cannot be kept");
    await k.remove("fake", bad);
    await expect(k.restore("fake", "..")).rejects.toThrow("not kept");
    expect(k.dirOf("fake", "..")).toBeUndefined();
    expect([existsSync(dir), calls]).toEqual([false, []]);
  });

  test("a restart keeps the list and removes an interrupted copy; what cannot be read is left alone", async () => {
    const k = make();
    await k.keep("fake", [{ id: "a", workspaceId: "w1" }], "root");
    mkdirSync(at("interrupted"));
    writeFileSync(path.join(at("interrupted"), "copy"), "{}");
    writeFileSync(path.join(at("interrupted"), "meta.json.tmp"), "{");
    mkdirSync(at("strange"));
    writeFileSync(path.join(at("strange"), "meta.json"), JSON.stringify({ id: "a", agent: "fake" }));
    const again = make();
    await again.load();
    expect(again.list()).toEqual(k.list());
    expect(again.dirOf("fake", "a")).toBe(at("a"));
    expect(readdirSync(path.join(dir, "fake")).sort()).toEqual(["a", "strange"]);
    expect((await again.keep("fake", [{ id: "strange" }], "root"))[0]!.error).toContain("another kept session");
    // the names of workspaces that are gone are not shown
    const later = make({ workspaceExists: () => false });
    await later.load();
    expect(later.list()[0]!.workspaceId).toBeUndefined();
  });

  test("refreshing takes what changed and nothing else, and keeps what the agent deleted", async () => {
    const k = make();
    await k.keep("fake", [{ id: "a", workspaceId: "w1" }, { id: "c" }], "root");
    const kept = k.list().find((s) => s.id === "a")!.keptAt;
    calls = [];
    told = [];
    await k.refresh();
    expect([calls, told]).toEqual([[], []]);
    agent.set("a", { text: "went on", at: 40 });
    agent.delete("c");
    await Promise.all([k.refresh(), k.refresh()]);
    expect(calls).toEqual(["a"]);
    expect(k.list().map((s) => [s.id, s.title, s.workspaceId, s.keptBy])).toEqual([["a", "went on", "w1", "root"], ["c", "third", undefined, "root"]]);
    expect(k.list()[0]!.keptAt).toBe(kept);
    expect(told).toHaveLength(1);
    // one that fails keeps what it had
    agent.set("a", { text: "breaks", at: 50 });
    await k.refresh();
    expect([k.list()[0]!.title, existsSync(path.join(at("a"), "copy"))]).toEqual(["went on", true]);
  });

  test("a copy that would fill the disk is refused, the smaller ones go on", async () => {
    agent.set("a", { text: "x".repeat(2000), at: 1 });
    const k = make({ free: async () => MIN_FREE + 1000 });
    const failed = await k.keep("fake", [{ id: "a" }, { id: "c" }], "root");
    expect(failed).toEqual([{ id: "a", error: expect.stringContaining("not enough room") }]);
    expect(k.list().map((s) => s.id)).toEqual(["c"]);
    expect(await make().keep("fake", [], "root")).toEqual([]);
  });

  test("removed for good, and put back in the agent's history", async () => {
    const k = make();
    await k.keep("fake", [{ id: "a" }, { id: "c" }], "root");
    agent.clear();
    expect(await k.restore("fake", "a")).toBe("cd /work/a && agent a");
    expect([...agent.keys()]).toEqual(["a"]);
    await k.remove("fake", ["a", "never"]);
    expect(k.list().map((s) => s.id)).toEqual(["c"]);
    expect(existsSync(at("a"))).toBe(false);
    await expect(k.restore("fake", "a")).rejects.toThrow("not kept");
  });

  test("removing and putting back do not wait for a whole batch; what is removed while it waits is not copied after all", async () => {
    for (let i = 0; i < 20; i++) agent.set(`n${i}`, { text: `n${i}`, at: 100 + i });
    const k = make();
    await k.keep("fake", [{ id: "a" }, { id: "c" }], "root");
    agent.delete("c");
    calls = [];
    const batch = k.keep("fake", Array.from({ length: 20 }, (_, i) => ({ id: `n${i}` })), "root");
    await Promise.all([k.remove("fake", ["a", "n19"]), k.restore("fake", "c")]);
    expect(calls.length).toBeLessThan(3);
    expect([k.dirOf("fake", "a"), agent.has("c")]).toEqual([undefined, true]);
    expect(await batch).toEqual([]);
    expect(calls).toHaveLength(19);
    expect(k.dirOf("fake", "n19")).toBeUndefined();
    expect(told.at(-1)).toEqual({ done: -1, total: -1 });
    await k.keep("fake", [{ id: "n19" }], "root"); // asked again: kept
    expect(k.dirOf("fake", "n19")).toBeTruthy();
  });
});
