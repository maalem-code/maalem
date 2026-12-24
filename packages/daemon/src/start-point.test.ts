import { afterAll, beforeAll, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { startPoints } from "./start-point.js";

const root = realpathSync(mkdtempSync(path.join(tmpdir(), "maalem-start-")));
const dir = (n: string) => path.join(root, n);
const git = (n: string, ...a: string[]) => execFileSync("git", ["-C", dir(n), "-c", "user.email=t@example.test", "-c", "user.name=t", ...a], { encoding: "utf8" });
const repos = ["api", "web"].map((id) => ({ id, name: id, path: dir(id), createdAt: 1 }));
const commit = (n: string, m: string) => { git(n, "commit", "-q", "--allow-empty", "-m", m); return git(n, "rev-parse", "HEAD").trim(); };
let main = "", feat = "", other = "", worktree = "", web = "";

beforeAll(() => {
  for (const r of repos) { mkdirSync(r.path); git(r.id, "init", "-q", "-b", "main"); }
  main = commit("api", "main");
  git("api", "switch", "-qc", "feat");
  feat = commit("api", "feat");
  git("api", "worktree", "add", "-q", "-b", "wt", dir("api-wt"));
  worktree = commit("api-wt", "wt");
  git("api", "switch", "-qc", "other", "main");
  other = commit("api", "other"); // somebody else's session moved the shared checkout on
  commit("web", "one");
  git("web", "branch", "feat");
  web = commit("web", "main of web");
});
afterAll(() => rmSync(root, { recursive: true }));
const commits = async (past: Parameters<typeof startPoints>[1], carry = false) => { const m = await startPoints(repos, past, carry); return ["api", "web"].map((id) => m.get(id)!.commit); };

test("the branch the session was on, in the repository it was on it", async () => {
  expect(await commits({ places: [dir("api")], cwd: dir("api"), branch: "feat" })).toEqual([feat, web]);
});
test("a branch that is gone, or no branch at all: what the checkout is on", async () => {
  expect(await commits({ places: [dir("api")], cwd: dir("api"), branch: "deleted" })).toEqual([other, web]);
  expect(await commits({ places: [dir("api")], cwd: dir("api"), branch: "HEAD" })).toEqual([other, web]);
  expect(await commits(undefined)).toEqual([other, web]);
});
test("the worktree the session used stands for the repository", async () => {
  const past = { places: [dir("api"), dir("api-wt")], cwd: dir("api-wt"), branch: "gone" };
  expect(await commits(past)).toEqual([worktree, web]);
  expect((await startPoints(repos, past, true)).get("api")!.checkout).toBe(dir("api-wt"));
});
test("a folder that is gone: its branch when it is still there, else the repository's folder", async () => {
  expect((await startPoints(repos.slice(0, 1), { places: [dir("removed")], cwd: dir("removed"), branch: "wt" }, false)).get("api")!.commit).toBe(worktree);
  expect(await commits({ places: [dir("removed")], cwd: dir("removed"), branch: "deleted" })).toEqual([other, web]);
});
test("with the uncommitted work: the checkout's own commit, whatever the branch was; refused in the middle of a merge", async () => {
  expect((await commits({ places: [dir("api")], cwd: dir("api"), branch: "feat" }, true))[0]).toBe(other);
  writeFileSync(path.join(dir("web"), ".git/MERGE_HEAD"), `${web}\n`);
  await expect(startPoints(repos, { places: [dir("web")] }, true)).rejects.toThrow("web: a merge is unfinished");
  expect(await commits(undefined)).toEqual([other, web]); // nothing is taken from it: no reason to refuse
  rmSync(path.join(dir("web"), ".git/MERGE_HEAD"));
});
test("nothing is read from a commit that only looks like a branch", async () => {
  expect((await commits({ places: [], cwd: dir("api"), branch: main }))[0]).toBe(other);
});

test("with the uncommitted work: only of checkouts the session used that are still there; the others start clean and are not looked at", async () => {
  writeFileSync(path.join(dir("web"), ".git/MERGE_HEAD"), `${web}\n`);
  const one = await startPoints(repos, { places: [dir("api-wt")], cwd: dir("api-wt"), branch: "wt" }, true);
  expect([one.get("api"), one.get("web")]).toEqual([{ commit: worktree, checkout: dir("api-wt"), used: true }, { commit: web, used: false }]);
  // its folder is gone: nobody's work is taken from the main folder in its place, and it starts where it was
  const gone = await startPoints(repos.slice(0, 1), { places: [dir("removed")], cwd: dir("removed"), branch: "feat" }, true);
  expect(gone.get("api")).toEqual({ commit: feat, used: true });
  rmSync(path.join(dir("web"), ".git/MERGE_HEAD"));
});
test("a folder nobody can place: its branch counts for the only repository, not for each one that has such a branch", async () => {
  const past = { places: [], cwd: dir("removed"), branch: "feat" };
  expect(await commits(past)).toEqual([other, web]);
  expect((await startPoints(repos.slice(0, 1), past, false)).get("api")!.commit).toBe(feat);
});
test("a checkout on no branch: its commit, with or without the uncommitted work", async () => {
  git("api", "switch", "-q", "--detach", feat);
  const past = { places: [dir("api")], cwd: dir("api"), branch: "HEAD" };
  expect([(await commits(past))[0], (await commits(past, true))[0]]).toEqual([feat, feat]);
  git("api", "switch", "-q", "other");
});
