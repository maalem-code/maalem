import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { appendFileSync, chmodSync, closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, truncateSync, utimesSync, writeFileSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { claudeHistory, projectDirName } from "./history.js";

const root = realpathSync(mkdtempSync(path.join(tmpdir(), "maalem-claude-kept-")));
afterAll(() => rmSync(root, { recursive: true }));
const h = claudeHistory(() => root);
let n = 0;
let id = "";
let kept = "";
let original = "";
const line = (text: string, cwd = "/work/api") => `${JSON.stringify({ type: "user", uuid: `u${++n}`, cwd, gitBranch: "feat/x", timestamp: "2026-12-01T10:00:00.000Z", message: { role: "user", content: text } })}\n`;
const inProject = (cwd: string) => path.join(root, "projects", projectDirName(cwd), `${id}.jsonl`);
const put = (file: string, text: string) => { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, text); };
const copy = () => readFileSync(path.join(kept, "transcript.jsonl"), "utf8");
/** A folder as the daemon makes them for a new session. */
const worktree = () => { const d = path.join(root, ".maalem-worktrees/api", (++n).toString(16).padStart(8, "0")); mkdirSync(d, { recursive: true }); return d; };
/** Prepares the session for `cwd`: the file made for it, which has an id of its own. */
const prepared = async (cwd: string, dir?: string) => path.join(path.dirname(inProject(cwd)), `${await h.prepare(id, cwd, dir)}.jsonl`);
const tale = (file: string) => readFileSync(file, "utf8").replace(/^\{"type":"maalem-copy"[^\n]*\n/, "");
const said = async (dir?: string) => (await h.open(id, undefined, undefined, dir)).events.map((e) => (e.data as { text: string }).text);

beforeEach(() => {
  id = `s${++n}`;
  kept = path.join(root, "kept", id);
  mkdirSync(kept, { recursive: true });
  original = inProject("/work/api");
  put(original, line("one") + line("two"));
});

describe("keeping a Claude Code session", () => {
  test("the copy says what it holds, for this account only, and leaves the original as it was", async () => {
    const before = readFileSync(original, "utf8");
    const s = await h.keep(id, kept);
    expect(s).toMatchObject({ id, cwd: "/work/api", title: "one", branch: "feat/x", size: before.length, updatedAt: Math.round(statSync(original).mtimeMs) });
    expect(s).toEqual((await h.list()).find((x) => x.id === id)!);
    expect(copy()).toBe(before);
    expect(readFileSync(original, "utf8")).toBe(before);
    expect(statSync(path.join(kept, "transcript.jsonl")).mode & 0o077).toBe(0);
  });

  test("again: only what was added, up to the last complete line; written anew, all of it", async () => {
    await h.keep(id, kept);
    const ino = statSync(path.join(kept, "transcript.jsonl")).ino;
    const third = line("three");
    appendFileSync(original, third + line("four").slice(0, 40));
    await h.keep(id, kept);
    expect(statSync(path.join(kept, "transcript.jsonl")).ino).toBe(ino);
    expect(copy()).toEndWith(third);
    writeFileSync(original, line("another beginning") + line("and more") + line("than before") + line("in it"));
    await h.keep(id, kept);
    expect(copy()).toBe(readFileSync(original, "utf8"));
  });

  test("an addition that was interrupted in the middle of a line goes on from there, and is never read or resumed as it is", async () => {
    await h.keep(id, kept);
    const whole = copy();
    const third = line("three");
    appendFileSync(path.join(kept, "transcript.jsonl"), third.slice(0, 30));
    const cwd = worktree();
    rmSync(original);
    expect(await said(kept)).toEqual(["one", "two"]);
    const made = await prepared(cwd, kept);
    expect(tale(made)).toBe(whole);
    rmSync(made);
    put(original, whole + third);
    await h.keep(id, kept);
    expect(copy()).toBe(whole + third);
  });

  test("an original that lost its end, or that cannot be read whole, does not take the copy with it", async () => {
    await h.keep(id, kept);
    const whole = copy();
    truncateSync(original, whole.indexOf("\n") + 1);
    await h.keep(id, kept);
    expect(copy()).toBe(whole);
    writeFileSync(original, "x".repeat(whole.length * 2)); // not one complete line
    await h.keep(id, kept).catch(() => {});
    expect(copy()).toBe(whole);
  });

  test("the original deleted: the copy is opened, digested and resumed from", async () => {
    await h.keep(id, kept);
    const whole = copy();
    rmSync(original);
    await expect(h.open(id)).rejects.toThrow("no longer exists");
    expect(await said(kept)).toEqual(["one", "two"]);
    expect(await h.digest(id, kept)).toContain("Person: two");
    const cwd = worktree();
    const made = await prepared(cwd, kept);
    expect(tale(made)).toBe(whole);
    // what is said next goes to the transcript of the new folder: it is another end, neither the kept session's nor a reason to change it
    appendFileSync(made, line("said in Maalem", cwd));
    expect(await said(kept)).toEqual(["one", "two"]);
    await h.keep(id, kept);
    expect(copy()).toBe(whole);
  });

  test("the original wins over the copy, also when its folder has another name than the one it began in", async () => {
    rmSync(original);
    const elsewhere = inProject("/links/api");
    put(elsewhere, line("one"));
    await h.keep(id, kept);
    appendFileSync(elsewhere, line("went on"));
    expect(await said(kept)).toEqual(["one", "went on"]);
  });

  test("a new version that holds no conversation does not take the place of the copy, nor is it read instead", async () => {
    await h.keep(id, kept);
    const whole = copy();
    writeFileSync(original, `${JSON.stringify({ type: "queue-operation", operation: "enqueue" })}\n`);
    expect(await h.keep(id, kept)).toMatchObject({ id, title: "one", cwd: "/work/api" });
    expect(copy()).toBe(whole);
    expect(await said(kept)).toEqual(["one", "two"]);
    const cwd = worktree();
    expect(tale(await prepared(cwd, kept))).toBe(whole);
    await expect(h.restore(id, kept)).rejects.toThrow("left as it is");
  });

  test("nor does one written just when it is copied, after it was looked at", async () => {
    const date = new Date(1_800_000_000_000);
    utimesSync(original, date, date);
    await h.keep(id, kept);
    const whole = copy();
    const junk = JSON.stringify({ type: "queue-operation" });
    writeFileSync(original, `${junk}${" ".repeat(whole.length - junk.length - 1)}\n`); // same date and size: what was read of it still counts
    utimesSync(original, date, date);
    await expect(h.keep(id, kept)).rejects.toThrow("nothing was said");
    expect(copy()).toBe(whole);
    expect(readdirSync(kept)).toEqual(["transcript.jsonl"]);
  });

  test("another beginning that holds less: it is what is read and resumed, and the copy it replaces stays beside it", async () => {
    await h.keep(id, kept);
    const whole = copy();
    writeFileSync(original, line("anew"));
    await h.keep(id, kept);
    expect(copy()).toBe(readFileSync(original, "utf8"));
    rmSync(original);
    expect(await said(kept)).toEqual(["anew"]);
    const older = readdirSync(kept).filter((f) => f.startsWith("before-"));
    expect(older.map((f) => readFileSync(path.join(kept, f), "utf8"))).toEqual([whole]);
  });

  test("a copy made for a Maalem session is not the original, whatever the name of the original's folder", async () => {
    rmSync(original);
    const elsewhere = inProject("/links/api");
    put(elsewhere, line("one"));
    const ours = ["/work/.maalem-worktrees/api/0123abcd", "/data/sessions/0123abcd"].map(inProject);
    const later = new Date(Date.now() + 60_000);
    for (const f of ours) { put(f, line("one") + line("said in Maalem", "/work/.maalem-worktrees/api/0123abcd")); utimesSync(f, later, later); }
    await h.keep(id, kept);
    expect(copy()).toBe(readFileSync(elsewhere, "utf8"));
    expect((await h.list()).find((s) => s.id === id)!.gone).toBeUndefined();
    appendFileSync(elsewhere, line("went on"));
    await h.keep(id, kept);
    expect(copy()).toBe(readFileSync(elsewhere, "utf8"));
    // the original gone: said so, and the kept copy is used, not the other end
    rmSync(elsewhere);
    expect((await h.list()).find((s) => s.id === id)!.gone).toBe(true);
    expect(await said(kept)).toEqual(["one", "went on"]);
    // one kept when only ours was left does not make ours the original for good
    const late = `${kept}-late`;
    mkdirSync(late);
    await h.keep(id, late);
    put(elsewhere, line("one") + line("back"));
    expect(await said(late)).toEqual(["one", "back"]);
  });

  test("what is read without a cursor is what would be resumed, not what was read a moment ago", async () => {
    const ours = inProject("/work/.maalem-worktrees/api/0123abcd");
    await h.keep(id, kept);
    rmSync(original);
    put(ours, line("one") + line("said in Maalem"));
    expect(await said()).toEqual(["one", "said in Maalem"]);
    expect(await said(kept)).toEqual(["one", "two"]);
    const { cursor } = await h.open(id, undefined, undefined, kept);
    appendFileSync(ours, line("more"));
    expect(await h.open(id, cursor, undefined, kept)).toMatchObject({ reset: false, events: [] });
    put(original, line("one") + line("two") + line("back"));
    expect(await said(kept)).toEqual(["one", "two", "back"]);
  });

  test("an addition that fails half way takes back what it wrote", async () => {
    await h.keep(id, kept);
    const whole = copy();
    appendFileSync(original, line("x".repeat(3 * 1024 * 1024)));
    // a limit on the size of the files this process writes: the first megabyte goes through, the rest does not
    const code = `import { claudeHistory } from ${JSON.stringify(path.join(import.meta.dir, "history.ts"))}; await claudeHistory(() => ${JSON.stringify(root)}).keep(${JSON.stringify(id)}, ${JSON.stringify(kept)}).then(() => console.log("kept"), (e) => console.log(e.code));`;
    const p = Bun.spawnSync(["sh", "-c", 'trap "" XFSZ; ulimit -f 2048; exec "$0" -e "$1"', process.execPath, code]);
    expect(p.stdout.toString().trim()).toBe("EFBIG");
    expect(copy()).toBe(whole);
    await h.keep(id, kept);
    expect(copy()).toBe(readFileSync(original, "utf8"));
  });

  test("one odd transcript does not break the list", async () => {
    const odd = { type: "user", cwd: { a: 1 }, gitBranch: 3, timestamp: 5, message: { content: [null, 4, { type: "text", text: { b: 1 } }] } };
    const file = path.join(path.dirname(original), `odd${id}.jsonl`);
    writeFileSync(file, `null\n[]\n${JSON.stringify(odd)}\n${JSON.stringify({ type: "ai-title", aiTitle: ["x"] })}\n`);
    expect((await h.list()).map((s) => s.id)).toContain(id);
    expect((await h.list()).find((s) => s.id === `odd${id}`)).toBeUndefined();
    appendFileSync(file, line("a real one"));
    expect((await h.list()).find((s) => s.id === `odd${id}`)).toMatchObject({ title: "a real one", cwd: "/work/api" });
    expect((await h.open(`odd${id}`)).title).toBeUndefined();
    rmSync(file);
  });

  test("restored where it was, once, over nothing", async () => {
    await h.keep(id, kept);
    const whole = copy();
    rmSync(original);
    await h.restore(id, kept);
    expect(readFileSync(original, "utf8")).toBe(whole);
    appendFileSync(original, line("went on in Claude Code"));
    await h.restore(id, kept);
    expect(readFileSync(original, "utf8")).toContain("went on in Claude Code");
  });

  test("what is prepared is as the session is now, dated now, and can be taken back; the original cannot", async () => {
    const old = new Date("2026-01-01");
    utimesSync(original, old, old);
    const cwd = worktree();
    const made = await prepared(cwd);
    expect(tale(made)).toBe(readFileSync(original, "utf8"));
    expect(Date.now() - statSync(made).mtimeMs).toBeLessThan(60_000);
    await h.discard(path.basename(made, ".jsonl"), cwd);
    expect(existsSync(path.dirname(inProject(cwd)))).toBe(false);
    put(inProject(cwd), line("began here", cwd));
    await h.discard(id, cwd);
    expect(existsSync(inProject(cwd))).toBe(true);
  });

  test("a copy that fails leaves nothing that looks like one", async () => {
    writeFileSync(original, "");
    await expect(h.keep(id, kept)).rejects.toThrow("empty");
    writeFileSync(original, `${JSON.stringify({ type: "queue-operation" })}\n`);
    await expect(h.keep(id, kept)).rejects.toThrow("nothing was said");
    writeFileSync(original, line("one"));
    const cwd = worktree();
    const dir = path.dirname(inProject(cwd));
    put(path.join(dir, "other.jsonl"), line("another one"));
    chmodSync(dir, 0o500);
    await expect(h.prepare(id, cwd)).rejects.toThrow();
    chmodSync(dir, 0o700);
    expect(readdirSync(dir)).toEqual(["other.jsonl"]);
  });

  test("ids that are not plain are refused", async () => {
    for (const bad of ["../x", "a/b", "..", ".", ""]) {
      const calls = [() => h.keep(bad, kept), () => h.restore(bad, kept), () => h.discard(bad, root), () => h.prepare(bad, root, kept), () => h.open(bad, undefined, undefined, kept), () => h.digest(bad, kept)];
      for (const call of calls) await expect(call()).rejects.toThrow("invalid");
    }
  });
});

test("a transcript of hundreds of megabytes is listed, kept, read and digested without being held in memory", async () => {
  const MB = 1024 * 1024;
  rmSync(original);
  const big = path.join(root, "big", "projects", projectDirName("/work/api"));
  mkdirSync(big, { recursive: true });
  const fd = openSync(path.join(big, "big.jsonl"), "w");
  writeSync(fd, line("the first question"));
  // results of a megabyte each, and one line longer than what is read at once
  const result = (size: number) => `${JSON.stringify({ type: "user", cwd: "/work/api", timestamp: "2026-12-01T10:00:00.000Z", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t", content: "y".repeat(size) }] } })}\n`;
  writeSync(fd, result(9 * MB));
  const block = result(MB);
  for (let i = 0; i < 500; i++) writeSync(fd, block);
  writeSync(fd, line("the last question"));
  closeSync(fd);
  const dir = path.join(root, "big", "kept");
  mkdirSync(dir);
  const run = (code: string) => {
    const p = Bun.spawnSync([process.execPath, "-e", `import { claudeHistory } from ${JSON.stringify(path.join(import.meta.dir, "history.ts"))}; const h = claudeHistory(() => ${JSON.stringify(path.join(root, "big"))}); const dir = ${JSON.stringify(dir)}; ${code}`]);
    expect(p.stderr.toString()).toBe("");
    return { out: p.stdout.toString(), rss: p.resourceUsage!.maxRSS / MB };
  };
  const idle = run("").rss;
  const { out, rss } = run(`await h.list(); const s = await h.keep("big", dir); const v = await h.open("big"); const d = await h.digest("big"); console.log(s.title, v.events.length + v.earlier, d.includes("the last question"));`);
  expect(out.trim()).toBe("the first question 503 true");
  expect(rss - idle).toBeLessThan(300); // the file is more than 500 MB, and is read four times
}, 30_000);
