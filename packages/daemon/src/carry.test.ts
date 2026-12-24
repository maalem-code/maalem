import { afterAll, beforeAll, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { carryPending, refuseTooLarge, refuseUnfinished } from "./carry.js";
import { MIN_FREE } from "./disk.js";

const root = realpathSync(mkdtempSync(path.join(tmpdir(), "maalem-carry-")));
const from = path.join(root, "from");
const to = path.join(root, "to");
const outside = path.join(root, "outside");
const git = (dir: string, ...a: string[]) => execFileSync("git", ["-C", dir, ...a], { encoding: "utf8" });
const put = (p: string, text: string) => { mkdirSync(path.dirname(path.join(from, p)), { recursive: true }); writeFileSync(path.join(from, p), text); };
const status = (dir: string) => git(dir, "status", "--porcelain", "-z", "-uall").split("\0").sort();

beforeAll(() => {
  for (const d of [from, outside]) mkdirSync(d);
  git(from, "init", "-q", "-b", "main");
  git(from, "config", "user.email", "t@example.test");
  git(from, "config", "user.name", "t");
  for (const f of ["keep", "edit", "gone", "folder/was", "file", "run.sh"]) put(f, "one\n");
  put(".gitignore", "secret\n");
  symlinkSync(outside, path.join(from, "way-out"));
  git(from, "add", ".");
  git(from, "commit", "-qm", "init");
  git(from, "worktree", "add", "-q", "-b", "copy", to);
});
afterAll(() => rmSync(root, { recursive: true }));

test("the worktree ends up as the checkout is, which does not change", async () => {
  put("edit", "two\n");
  put("new [1] é.txt", "new\n");
  put("secret", "never copied\n");
  unlinkSync(path.join(from, "gone"));
  chmodSync(path.join(from, "run.sh"), 0o755);
  symlinkSync("edit", path.join(from, "link"));
  // a folder becomes a file, a file a folder, and a link that leads outside a real folder
  rmSync(path.join(from, "folder"), { recursive: true });
  put("folder", "a file now\n");
  unlinkSync(path.join(from, "file"));
  put("file/inside", "a folder now\n");
  unlinkSync(path.join(from, "way-out"));
  put("way-out/x", "stays in\n");
  mkdirSync(path.join(from, "nested"));
  git(path.join(from, "nested"), "init", "-q");
  writeFileSync(path.join(from, "nested/y"), "y");
  const index = readFileSync(path.join(from, ".git/index"));

  const r = await carryPending(from, to);
  expect(readFileSync(path.join(from, ".git/index")).equals(index)).toBe(true); // before the checks below, whose git status refreshes it
  expect(r.left).toEqual(["nested"]);
  expect(status(to)).toEqual(status(from).filter((l) => !l.includes("nested")));
  expect(git(to, "diff", "HEAD")).toBe(git(from, "diff", "HEAD"));
  expect(readFileSync(path.join(to, "new [1] é.txt"), "utf8")).toBe("new\n");
  expect(statSync(path.join(to, "run.sh")).mode & 0o111).toBeTruthy();
  expect(readlinkSync(path.join(to, "link"))).toBe("edit");
  expect(existsSync(path.join(to, "secret"))).toBe(false);
  expect(lstatSync(path.join(to, "way-out")).isDirectory()).toBe(true);
  expect(existsSync(path.join(outside, "x"))).toBe(false);
});

/** A repository of its own, with one commit, and a worktree beside it on the same commit. */
function pair(name: string): { a: string; b: string } {
  const [a, b] = [path.join(root, name), path.join(root, `${name}-copy`)];
  mkdirSync(a);
  git(a, "init", "-q", "-b", "main");
  git(a, "config", "user.email", "t@example.test");
  git(a, "config", "user.name", "t");
  mkdirSync(path.join(a, "Dir"));
  for (const f of ["name", "Dir/inside", "kept", "twice"]) writeFileSync(path.join(a, f), "one\n");
  git(a, "add", ".");
  git(a, "commit", "-qm", "init");
  git(a, "worktree", "add", "-q", "-b", "copy", b);
  return { a, b };
}

test("a file or a folder renamed only by the case of its name keeps its new name; one git no longer follows stays", async () => {
  const { a, b } = pair("case");
  for (const [from, to] of [["name", "Name"], ["Dir", "dir"]] as const) { git(a, "mv", from, "between"); git(a, "mv", "between", to); }
  git(a, "rm", "-q", "--cached", "twice");
  expect(await carryPending(a, b)).toEqual({ carried: 6, left: [] });
  expect(readdirSync(b).sort()).toEqual([".git", "Name", "dir", "kept", "twice"]);
  expect(readdirSync(path.join(b, "dir"))).toEqual(["inside"]);
});

test("a checkout in the middle of a merge, a rebase, a cherry-pick or a revert, or with files in conflict, is refused", async () => {
  const { a, b } = pair("half");
  const commit = (text: string) => { writeFileSync(path.join(a, "kept"), text); git(a, "commit", "-qam", text); };
  git(a, "switch", "-qc", "side");
  commit("side\n");
  git(a, "switch", "-q", "main");
  commit("main\n");
  await refuseUnfinished(a, "half");
  await refuseUnfinished(b, "half");
  for (const [what, ...cmd] of [["a merge", "merge", "side"], ["a rebase", "rebase", "side"], ["a cherry-pick", "cherry-pick", "side"], ["a revert", "revert", "--no-edit", "side"]] as const) {
    expect(() => execFileSync("git", ["-C", a, ...cmd], { stdio: "ignore" })).toThrow();
    await expect(refuseUnfinished(a, "half")).rejects.toThrow(`half: ${what} is unfinished`);
    await refuseUnfinished(b, "half"); // a worktree of the same repository is not concerned
    git(a, cmd[0], "--abort");
  }
  writeFileSync(path.join(a, "kept"), "not committed\n");
  git(a, "stash");
  commit("again\n");
  expect(() => execFileSync("git", ["-C", a, "stash", "pop"], { stdio: "ignore" })).toThrow();
  await expect(refuseUnfinished(a, "half")).rejects.toThrow("in conflict");
});

const caseMatters = (() => { writeFileSync(path.join(tmpdir(), "Maalem-Case"), ""); const r = !existsSync(path.join(tmpdir(), "maalem-case")); unlinkSync(path.join(tmpdir(), "Maalem-Case")); return r; })();

test.skipIf(caseMatters)("a deletion is never followed through a link that took the place of a folder", async () => {
  const { a, b } = pair("links");
  const victim = path.join(root, "links-outside");
  mkdirSync(path.join(victim, "empty"), { recursive: true });
  writeFileSync(path.join(victim, "victim"), "not ours\n");
  // a commit that holds a link `a` and a file `A/victim`: one and the same name here
  const blob = (text: string) => execFileSync("git", ["-C", a, "hash-object", "-w", "--stdin"], { input: text, encoding: "utf8" }).trim();
  const tree = (lines: string) => execFileSync("git", ["-C", a, "mktree"], { input: lines, encoding: "utf8" }).trim();
  const f = blob("one\n");
  const inner = tree(`100644 blob ${f}\tvictim\n`);
  const deep = tree(`040000 tree ${inner}\tempty\n100644 blob ${f}\tvictim\n`);
  const top = tree(`040000 tree ${deep}\tA\n120000 blob ${blob(victim)}\ta\n`);
  const commit = git(a, "commit-tree", "-m", "both", top).trim();
  for (const d of [a, b]) git(d, "reset", "-q", "--hard", commit);
  for (const d of [a, b]) { rmSync(path.join(d, "a"), { recursive: true, force: true }); symlinkSync(victim, path.join(d, "a")); }
  await carryPending(a, b);
  expect(readFileSync(path.join(victim, "victim"), "utf8")).toBe("not ours\n");
  expect(existsSync(path.join(victim, "empty"))).toBe(true);
});

test("a file git no longer follows and now ignores is left as the commit has it, and named", async () => {
  const { a, b } = pair("untracked");
  git(a, "rm", "-q", "--cached", "kept");
  writeFileSync(path.join(a, ".gitignore"), "kept\n");
  writeFileSync(path.join(a, "kept"), "a secret by now\n");
  expect(await carryPending(a, b)).toEqual({ carried: 1, left: ["kept"] });
  expect(readFileSync(path.join(b, "kept"), "utf8")).toBe("one\n");
});

test("asking whether a checkout is in the middle of something runs none of the programs its configuration names", async () => {
  const { a } = pair("monitor");
  git(a, "config", "core.fsmonitor", `touch ${path.join(root, "monitor-ran")}; false`);
  await refuseUnfinished(a, "monitor");
  expect(existsSync(path.join(root, "monitor-ran"))).toBe(false);
});

test("what would leave less than 1 GB free is refused", async () => {
  const { a } = pair("large");
  writeFileSync(path.join(a, "big"), "x".repeat(5000));
  await refuseTooLarge([a], root, async () => MIN_FREE + 5000);
  await expect(refuseTooLarge([a], root, async () => MIN_FREE + 4999)).rejects.toThrow("not enough room");
});
