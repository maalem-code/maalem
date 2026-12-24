import { afterAll, beforeAll, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { gitPlace, repoFinder } from "./git-place.js";

const root = realpathSync(mkdtempSync(path.join(tmpdir(), "maalem-place-")));
const dir = (...p: string[]) => path.join(root, ...p);
const git = (at: string, ...a: string[]) => execFileSync("git", ["-C", at, "-c", "user.email=t@example.test", "-c", "user.name=t", ...a], { encoding: "utf8" });
const repo = (id: string, p: string) => ({ id, name: id, path: p, createdAt: 1 });

beforeAll(() => {
  for (const n of ["home", "home/app", "home/other"]) {
    mkdirSync(dir(n, "src/deep"), { recursive: true });
    git(dir(n), "init", "-q", "-b", "main");
    git(dir(n), "commit", "-q", "--allow-empty", "-m", "init");
  }
  git(dir("home/app"), "worktree", "add", "-q", "-b", "wt", dir("home/app-wt"));
  git(dir("home/app"), "-c", "protocol.file.allow=always", "submodule", "--quiet", "add", dir("home/other"), "sub");
  symlinkSync(dir("home/app"), dir("link"));
  mkdirSync(dir("home/loose"));
});
afterAll(() => rmSync(root, { recursive: true }));

test("a folder is placed as git places it: checkout, worktree, submodule, link", () => {
  for (const at of ["home/app/src/deep", "home/app-wt", "home/app/sub", "link/src"]) {
    const g = (...a: string[]) => git(dir(at), "rev-parse", ...a).trim();
    const p = gitPlace(dir(at), dir("home"))!;
    expect([p.top, p.common]).toEqual([g("--show-toplevel"), realpathSync(path.resolve(dir(at), g("--git-common-dir")))]);
  }
  expect(gitPlace(dir("home/app-wt"), dir("home"))!.root).toBe(dir("home/app"));
  expect(gitPlace(dir("home/app/sub"), dir("home"))!.root).toBe(dir("home/app/sub"));
});

test("a folder that is gone is placed by its parent; the home folder is no repository", () => {
  expect(gitPlace(dir("home/app/.worktrees/gone/src"), dir("home"))!.root).toBe(dir("home/app"));
  expect(gitPlace(dir("home/loose"), dir("home"))).toBeUndefined();
  expect(gitPlace(dir("home/gone"), dir("home"))).toBeUndefined();
  expect(gitPlace("not/absolute")).toBeUndefined();
});

test("a `.git` that is not a file or a folder is not read: a pipe would never answer", () => {
  mkdirSync(dir("home/pipe"));
  execFileSync("mkfifo", [dir("home/pipe/.git")]);
  const p = Bun.spawnSync([process.execPath, "-e", `import { gitPlace } from ${JSON.stringify(path.join(import.meta.dir, "git-place.ts"))}; console.log(gitPlace(${JSON.stringify(dir("home/pipe"))}))`], { timeout: 3000 });
  expect(p.stdout.toString().trim()).toBe("undefined");
});

test("the registered repository of a session, or the folder to add", () => {
  const find = repoFinder([repo("app", dir("home/app"))], dir("home"));
  expect(find([dir("home/app-wt/src"), dir("home/other")])).toEqual({ repoId: "app" });
  expect(find([undefined, dir("home/loose"), dir("home/other/src")])).toEqual({ root: dir("home/other") });
  expect(find([dir("home/loose")])).toEqual({});
  // a worktree may be registered by itself: the exact checkout first
  expect(repoFinder([repo("app", dir("home/app")), repo("wt", dir("home/app-wt"))], dir("home"))([dir("home/app-wt")])).toEqual({ repoId: "wt" });
});
