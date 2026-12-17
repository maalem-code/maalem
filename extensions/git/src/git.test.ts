import { afterAll, describe, expect, it } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { git, isHash, LOG_FORMAT, newPath, parseBlame, parseLog, parseNumstat, parseRefs } from "./git.js";

describe("parsers", () => {
  it("parses decorations", () => {
    expect(parseRefs("HEAD -> main, origin/main, origin/HEAD, tag: v1, feature/x", ["origin"])).toEqual([
      { name: "main", kind: "branch", current: true },
      { name: "origin/main", kind: "remote" },
      { name: "v1", kind: "tag" },
      { name: "feature/x", kind: "branch" },
    ]);
    expect(parseRefs("HEAD", [])).toEqual([{ name: "HEAD", kind: "head" }]);
    expect(parseRefs("", [])).toEqual([]);
  });

  it("parses log records, including subjects with separators and empty parents", () => {
    const rec = (h: string, p: string, subject: string) => `\x1e${h}\x1f${p}\x1fAda\x1fada@x.io\x1f1700000000\x1f${h === "a" ? "HEAD -> main" : ""}\x1f${subject}\n`;
    const commits = parseLog(rec("a", "b c", "Merge: x\x1fy") + rec("b", "", "root"), []);
    expect(commits).toHaveLength(2);
    expect(commits[0]).toMatchObject({ hash: "a", parents: ["b", "c"], author: "Ada", email: "ada@x.io", time: 1700000000, subject: "Merge: x\x1fy" });
    expect(commits[0]!.refs[0]!.current).toBe(true);
    expect(commits[1]!.parents).toEqual([]);
  });

  it("parses numstat, binary files and renames", () => {
    expect(parseNumstat("3\t1\tsrc/a.ts\n-\t-\timg.png\n0\t0\tsrc/{old => new}/b.ts\n\n")).toEqual([
      { path: "src/a.ts", adds: 3, dels: 1 },
      { path: "img.png", adds: null, dels: null },
      { path: "src/new/b.ts", adds: 0, dels: 0 },
    ]);
    expect(newPath("a.ts => b.ts")).toBe("b.ts");
    expect(newPath("{ => sub}/f.ts")).toBe("sub/f.ts");
  });

  it("validates hashes", () => {
    expect(isHash("abc1234")).toBe(true);
    expect(isHash("--all")).toBe(false);
    expect(isHash("HEAD")).toBe(false);
    expect(isHash("abc123; rm")).toBe(false);
  });
});

describe("against a real repository", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "maalem-git-"));
  const run = (...args: string[]) => execFileSync("git", args, { cwd: dir, env: { ...process.env, GIT_AUTHOR_NAME: "Ada", GIT_AUTHOR_EMAIL: "ada@x.io", GIT_COMMITTER_NAME: "Bob", GIT_COMMITTER_EMAIL: "bob@x.io" } }).toString();
  run("init", "-q", "-b", "main");
  writeFileSync(path.join(dir, "f.txt"), "one\ntwo\n");
  run("add", "."); run("commit", "-qm", "first");
  run("checkout", "-qb", "feature");
  writeFileSync(path.join(dir, "f.txt"), "one\ntwo\nthree\n");
  run("commit", "-qam", "add three");
  run("checkout", "-q", "main");
  writeFileSync(path.join(dir, "g.txt"), "g\n");
  run("add", "."); run("commit", "-qm", "add g");
  run("merge", "-q", "--no-ff", "feature", "-m", "Merge feature");
  afterAll(() => {});

  it("logs all branches with parents and refs", async () => {
    const commits = parseLog(await git(dir, ["log", "--all", "--date-order", `--format=${LOG_FORMAT}`]), []);
    expect(commits.map((c) => c.subject)).toEqual(["Merge feature", "add g", "add three", "first"]);
    expect(commits[0]!.parents).toHaveLength(2);
    expect(commits[0]!.refs.map((r) => r.name)).toContain("main");
    expect(commits[2]!.refs.map((r) => r.name)).toContain("feature");
  });

  it("blames lines to the commit that wrote them", async () => {
    const lines = parseBlame(await git(dir, ["blame", "--line-porcelain", "HEAD", "--", "f.txt"]));
    expect(lines.map((l) => [l.text, l.summary])).toEqual([["one", "first"], ["two", "first"], ["three", "add three"]]);
    expect(lines[0]).toMatchObject({ line: 1, author: "Ada" });
    expect(lines[2]!.hash).toHaveLength(40);
  });

  it("shows a merge against its first parent", async () => {
    const head = (await git(dir, ["rev-parse", "HEAD"])).trim();
    const stat = parseNumstat(await git(dir, ["show", "--first-parent", "-m", "-M", "--numstat", "--format=", head]));
    expect(stat).toEqual([{ path: "f.txt", adds: 1, dels: 0 }]);
  });

  it("reports git errors as messages", async () => {
    await expect(git(dir, ["show", "0000000000000000000000000000000000000000"])).rejects.toThrow();
  });
});
