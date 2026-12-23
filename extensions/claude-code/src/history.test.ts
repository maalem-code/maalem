import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, utimesSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { claudeHistory, projectDirName } from "./history.js";

const root = mkdtempSync(path.join(tmpdir(), "maalem-claude-"));
afterAll(() => rmSync(root, { recursive: true }));
const h = claudeHistory(() => root);

function write(project: string, id: string, lines: object[]) {
  const dir = path.join(root, "projects", projectDirName(project));
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, `${id}.jsonl`), lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
}
const user = (text: string, extra = {}) => ({ type: "user", cwd: "/work/api", gitBranch: "main", timestamp: "2026-12-01T10:00:00.000Z", message: { role: "user", content: text }, ...extra });

write("/work/api", "aaa", [
  { type: "queue-operation", operation: "enqueue", sessionId: "aaa" },
  user("<local-command-caveat>ignore me</local-command-caveat>"),
  user("Add a login endpoint"),
  { type: "assistant", cwd: "/work/api", message: { role: "assistant", content: [{ type: "text", text: "Done: POST /login" }, { type: "tool_use", name: "Edit" }] } },
  { type: "ai-title", aiTitle: "Login API", sessionId: "aaa" },
  { type: "cost-state", totalCostUSD: 0.5 },
  { type: "cost-state", totalCostUSD: 1.25 },
]);
write("/work/front", "bbb", [user("Fix the button", { cwd: "/work/front" }), { type: "bridge-session", sessionId: "bbb", bridgeSessionId: "cse_1" }]);
write("/work/empty", "ccc", [{ type: "queue-operation", operation: "enqueue" }]);

describe("claude history", () => {
  test("lists sessions of every project, newest first, with title, prompt, last cost and remote flag", async () => {
    const list = await h.list();
    expect(list.map((s) => s.id).sort()).toEqual(["aaa", "bbb"]); // the one nothing was said in is left out
    const a = list.find((s) => s.id === "aaa")!;
    expect(a).toMatchObject({ cwd: "/work/api", title: "Login API", firstPrompt: "Add a login endpoint", branch: "main", costUsd: 1.25 });
    expect(a.remote).toBeUndefined();
    const b = list.find((s) => s.id === "bbb")!;
    expect(b).toMatchObject({ cwd: "/work/front", title: "Fix the button", remote: true });
  });
  test("prepare copies the transcript to the folder of the new working directory and leaves the original", async () => {
    const cwd = mkdtempSync(path.join(tmpdir(), "maalem-cwd-"));
    expect(await h.prepare("aaa", cwd)).toBe("aaa");
    const copy = path.join(root, "projects", projectDirName(realpathSync(cwd)), "aaa.jsonl");
    expect(readFileSync(copy, "utf8")).toBe(readFileSync(path.join(root, "projects", projectDirName("/work/api"), "aaa.jsonl"), "utf8"));
    expect(existsSync(path.join(root, "projects", projectDirName("/work/api"), "aaa.jsonl"))).toBe(true);
    rmSync(cwd, { recursive: true });
  });
  test("an id that is not a plain id, or unknown, is refused", async () => {
    await expect(h.prepare("../../etc/passwd", "/tmp")).rejects.toThrow("invalid");
    await expect(h.prepare("nope", "/tmp")).rejects.toThrow("no longer exists");
    await expect(h.digest("a/b")).rejects.toThrow("invalid");
  });
  test("digest gives the title, first request and last exchanges as plain text", async () => {
    const d = await h.digest("aaa");
    expect(d).toContain("Title: Login API");
    expect(d).toContain("First request: Add a login endpoint");
    expect(d).toContain("Agent: Done: POST /login");
    expect(d).not.toContain("tool_use");
    expect(d).not.toContain("ignore me");
  });
  test("open reads the conversation; the command to go on is safe to paste", async () => {
    expect((await h.open("aaa")).events.map((e) => e.kind)).toEqual(["user_prompt", "update"]);
    await expect(h.open("../aaa")).rejects.toThrow("invalid");
    expect(h.continueCommand("aaa", "/work/it's mine")).toEndWith(`claude --resume 'aaa'`);
    expect(h.continueCommand("aaa", "/work/it's mine")).toStartWith(`cd '/work/it'\\''s mine' && `);
  });
  test("the branch listed is the one it is on now", async () => {
    write("/work/moved", "ddd", [user("start"), user("later", { gitBranch: "feat/next", cwd: "/work/moved/wt \"2\"" })]);
    expect((await h.list()).find((s) => s.id === "ddd")).toMatchObject({ branch: "feat/next", cwd: "/work/api", at: "/work/moved/wt \"2\"" });
  });
  test("the copy an import leaves behind is not a second session: list, open and the next import use the original", async () => {
    write("/work/orig", "eee", [user("start", { cwd: "/work/orig" }), user("went on after the import", { cwd: "/work/orig" })]);
    const copy = path.join(root, "projects", "-a--maalem-worktrees-orig-1234");
    mkdirSync(copy, { recursive: true });
    writeFileSync(path.join(copy, "eee.jsonl"), [user("start", { cwd: "/work/orig" }), user("said in Maalem", { cwd: "/a/.maalem-worktrees/orig/1234" })].map((l) => JSON.stringify(l)).join("\n") + "\n");
    const later = new Date(Date.now() + 60_000);
    utimesSync(path.join(copy, "eee.jsonl"), later, later); // written to last, and still the copy
    expect((await h.list()).filter((s) => s.id === "eee")).toHaveLength(1);
    expect(JSON.stringify((await h.open("eee")).events)).toContain("went on after the import");
    const cwd = mkdtempSync(path.join(tmpdir(), "maalem-cwd-"));
    await h.prepare("eee", cwd);
    expect(readFileSync(path.join(root, "projects", projectDirName(realpathSync(cwd)), "eee.jsonl"), "utf8")).toContain("went on after the import");
    rmSync(cwd, { recursive: true });
  });
});
