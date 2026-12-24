import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { baseOf, folderChanges, folderDiff, foldersFor, isWorktree } from "./folder-changes.js";

const root = realpathSync(mkdtempSync(path.join(tmpdir(), "maalem-folders-")));
const dir = (n: string) => path.join(root, n);
const git = (n: string, ...a: string[]) => execFileSync("git", ["-C", dir(n), ...a], { encoding: "utf8" });
const repo = (n: string) => ({ id: n, name: n, path: dir(n) });
beforeAll(() => {
  for (const n of ["api", "infra", "other"]) {
    mkdirSync(dir(n));
    git(n, "init", "-q", "-b", "main");
    git(n, "config", "user.email", "t@example.test");
    git(n, "config", "user.name", "t");
    for (const f of ["keep.txt", "gone.txt"]) writeFileSync(path.join(dir(n), f), "one\n");
    git(n, "add", ".");
    git(n, "commit", "-qm", "init");
  }
  git("api", "switch", "-qc", "feat");
  writeFileSync(path.join(dir("api"), "keep.txt"), "one\ntwo\n");
  git("api", "commit", "-qam", "work");
  rmSync(path.join(dir("api"), "gone.txt"));
  writeFileSync(path.join(dir("api"), "new [1].txt"), "hello\n");
});
afterAll(() => rmSync(root, { recursive: true }));

describe("folderChanges", () => {
  test("committed and uncommitted work since the default branch, without touching the index", async () => {
    const index = readFileSync(path.join(dir("api"), ".git/index"));
    const c = await folderChanges({ id: "api", name: "api", dir: dir("api") });
    expect(c).toMatchObject({ branch: "feat", against: "main", ahead: 1, behind: 0, total: 3 });
    expect(c.files).toEqual([
      { path: "gone.txt", status: "D", adds: 0, dels: 1, pending: true },
      { path: "keep.txt", status: "M", adds: 1, dels: 0, pending: false },
      { path: "new [1].txt", status: "A", pending: true },
    ]);
    expect(readFileSync(path.join(dir("api"), ".git/index")).equals(index)).toBe(true);
  });
  test("the diff of a committed, a new and an unchanged file; nothing outside the folder", async () => {
    expect(await folderDiff(dir("api"), "keep.txt")).toContain("+two");
    expect(await folderDiff(dir("api"), "new [1].txt")).toContain("+hello");
    expect(await folderDiff(dir("infra"), "keep.txt")).toBe("");
    await expect(folderDiff(dir("api"), "../infra/keep.txt")).rejects.toThrow("outside");
  });
  test("looking at a folder runs none of the programs its git configuration names", async () => {
    const ran = path.join(root, "ran");
    git("other", "config", "filter.a=b.clean", `touch ${ran}-clean; cat`);
    git("other", "config", "filter.p.process", `touch ${ran}-process`);
    git("other", "config", "filter.p.required", "true");
    git("other", "config", "core.fsmonitor", `touch ${ran}-fsmonitor; false`);
    git("other", "config", "diff.x.textconv", `touch ${ran}-textconv; cat`);
    git("other", "config", "diff.external", `touch ${ran}-external`);
    writeFileSync(path.join(dir("other"), ".gitattributes"), "keep.txt filter=a=b diff=x\ngone.txt filter=p\nnew.txt filter=p\n");
    for (const f of ["keep.txt", "gone.txt", "new.txt"]) writeFileSync(path.join(dir("other"), f), "changed\n");
    const c = await folderChanges({ id: "o", name: "o", dir: dir("other") });
    expect(c.files.map((f) => f.path)).toEqual([".gitattributes", "gone.txt", "keep.txt", "new.txt"]);
    for (const f of ["keep.txt", "gone.txt", "new.txt"]) expect(await folderDiff(dir("other"), f)).toContain("+changed");
    expect(readdirSync(root).filter((f) => f.startsWith("ran"))).toEqual([]);
  });
  test("nor the command its configuration names to fetch what is missing, in a repository hidden in a folder of another one either", async () => {
    const ran = path.join(root, "ran-fetch");
    const nowhere = "1".repeat(40);
    const config = `[core]\n\trepositoryformatversion = 0\n\tworktree = .\n[remote "origin"]\n\turl = .\n\tpromisor = true\n\tuploadpack = "touch ${ran}; false"\n`;
    // ordinary files that a clone or a pull request can bring
    const hidden = path.join(dir("infra"), "packages/app");
    for (const d of ["objects", "refs/heads"]) mkdirSync(path.join(hidden, d), { recursive: true });
    writeFileSync(path.join(hidden, "HEAD"), "ref: refs/heads/main\n");
    writeFileSync(path.join(hidden, "refs/heads/main"), `${nowhere}\n`);
    writeFileSync(path.join(hidden, "config"), config);
    for (const f of await foldersFor([repo("infra")], [hidden, dir("infra")])) await folderChanges(f);
    await folderChanges({ id: "h", name: "h", dir: hidden });
    expect(readdirSync(root)).not.toContain("ran-fetch");
    rmSync(path.join(dir("infra"), "packages"), { recursive: true });
    // and one that is a repository of its own
    mkdirSync(dir("partial"));
    git("partial", "init", "-q", "-b", "main");
    writeFileSync(path.join(dir("partial"), ".git/refs/heads/main"), `${nowhere}\n`);
    writeFileSync(path.join(dir("partial"), ".git/config"), config.replace("\tworktree = .\n", ""));
    await folderChanges({ id: "p", name: "p", dir: dir("partial") });
    await folderDiff(dir("partial"), "x").catch(() => {});
    expect(readdirSync(root)).not.toContain("ran-fetch");
  });
  test("uncommitted work that undoes a commit is listed, with its diff", async () => {
    mkdirSync(dir("undo"));
    git("undo", "init", "-q", "-b", "main");
    git("undo", "config", "user.email", "t@example.test");
    git("undo", "config", "user.name", "t");
    writeFileSync(path.join(dir("undo"), "f.txt"), "one\n");
    git("undo", "add", ".");
    git("undo", "commit", "-qm", "init");
    git("undo", "switch", "-qc", "feat");
    writeFileSync(path.join(dir("undo"), "f.txt"), "two\n");
    writeFileSync(path.join(dir("undo"), "added.txt"), "new\n");
    git("undo", "add", ".");
    git("undo", "commit", "-qm", "work");
    writeFileSync(path.join(dir("undo"), "f.txt"), "one\n");
    rmSync(path.join(dir("undo"), "added.txt"));
    const c = await folderChanges({ id: "u", name: "u", dir: dir("undo") });
    expect(c.files).toEqual([{ path: "added.txt", status: "D", pending: true }, { path: "f.txt", status: "M", pending: true }]);
    expect(await folderDiff(dir("undo"), "f.txt")).toContain("-two");
  });
  test("a folder that is not a repository says so", async () => {
    expect((await folderChanges({ id: "x", name: "x", dir: root })).error).toBeTruthy();
  });
});

describe("baseOf", () => {
  test("a shared branch counts for what was cut from it, not for what was merged into it", async () => {
    mkdirSync(dir("dev"));
    git("dev", "init", "-q", "-b", "main");
    git("dev", "config", "user.email", "t@example.test");
    git("dev", "config", "user.name", "t");
    const commit = (m: string) => { git("dev", "commit", "-q", "--allow-empty", "-m", m); return git("dev", "rev-parse", "HEAD").trim(); };
    const shared = (name: string) => git("dev", "update-ref", `refs/remotes/origin/${name}`, "HEAD");
    const main = commit("main");
    shared("main");
    git("dev", "switch", "-qc", "develop");
    const develop = commit("on develop");
    shared("develop");
    expect((await baseOf(dir("dev"))).base).toBe(develop); // develop itself: nothing of its own
    git("dev", "switch", "-qc", "feat");
    commit("work");
    expect(await baseOf(dir("dev"))).toEqual({ base: develop, against: "origin/develop" });
    git("dev", "switch", "-q", "develop");
    git("dev", "merge", "-q", "--no-ff", "-m", "merge feat", "feat");
    shared("develop");
    git("dev", "switch", "-q", "feat");
    expect(await baseOf(dir("dev"))).toEqual({ base: main, against: "origin/main" }); // merged there, not on main yet
  });
});

describe("foldersFor", () => {
  const names = async (places?: string[]) => (await foldersFor([repo("api"), repo("infra")], places)).map((f) => path.basename(f.dir));
  test("all the workspace's folders without a session, only the ones it worked in with one", async () => {
    mkdirSync(path.join(dir("infra"), "sub"), { recursive: true });
    expect(await names()).toEqual(["api", "infra"]);
    expect(await names([path.join(dir("infra"), "sub")])).toEqual(["infra"]);
    expect(await names([dir("missing"), root])).toEqual([]);
  });
  test("the worktree used last stands for its repository; one the workspace does not have comes after", async () => {
    git("infra", "worktree", "add", "-q", "-b", "wt", dir("infra-wt"));
    expect(await names([dir("infra"), dir("infra-wt"), dir("other"), dir("api")])).toEqual(["api", "infra-wt", "other"]);
  });
});

test("a checkout that is only late: what is already on the default branch is told apart", async () => {
  execFileSync("git", ["clone", "-q", dir("infra"), dir("late")]);
  writeFileSync(path.join(dir("infra"), "merged.txt"), "same\n");
  rmSync(path.join(dir("infra"), "gone.txt"));
  git("infra", "add", "-A");
  git("infra", "commit", "-qm", "merged");
  git("late", "fetch", "-q");
  writeFileSync(path.join(dir("late"), "merged.txt"), "same\n");
  writeFileSync(path.join(dir("late"), "mine.txt"), "mine\n");
  rmSync(path.join(dir("late"), "keep.txt"));
  symlinkSync("nowhere", path.join(dir("late"), "keep.txt")); // cannot be read: it must not hide what the others are
  rmSync(path.join(dir("late"), "gone.txt"));
  const c = await folderChanges({ id: "l", name: "l", dir: dir("late") });
  expect(c.behind).toBe(1);
  expect(c.files.map((f) => [f.path, !!f.onMain])).toEqual([["gone.txt", true], ["keep.txt", false], ["merged.txt", true], ["mine.txt", false]]);
});

test("a linked worktree is told from the repository's main folder, a folder inside it too", () => {
  mkdirSync(path.join(dir("infra-wt"), "deep"), { recursive: true });
  expect([dir("infra-wt"), path.join(dir("infra-wt"), "deep"), dir("infra"), root, dir("missing")].map(isWorktree)).toEqual([true, true, false, false, false]);
});
