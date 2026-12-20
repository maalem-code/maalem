import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { MIGRATIONS, Store, repoNameFromPath, type SessionRow } from "./store.js";

const tmp = () => mkdtempSync(path.join(os.tmpdir(), "maalem-model-"));
const row = (id: string, o: Partial<SessionRow> = {}): SessionRow => ({
  id, repo_root: `/r/${id}`, worktree_dir: `/w/${id}`, branch: `maalem/${id}`, base: "abc", title: "", state: "idle",
  acp_session_id: null, mode: null, created_at: 1, updated_at: 1, cwd: null, task_id: null, ...o,
});

describe("repoNameFromPath", () => {
  test("keeps names usable as a path segment", () => {
    expect(repoNameFromPath("/a/b/my repo")).toBe("my-repo");
    expect(repoNameFromPath("/a/b/..weird")).toBe("weird");
    expect(repoNameFromPath("/")).toBe("repo");
    expect(repoNameFromPath("/a/b/..")).toBe("repo");
  });
});

describe("migration v3 keeps existing sessions", () => {
  test("a v2 database gets repos, mounts and cwd for its sessions", () => {
    const dir = tmp();
    const old = new Database(path.join(dir, "maalem.db"), { create: true });
    old.exec("PRAGMA foreign_keys = ON;");
    old.exec(MIGRATIONS[0] as string);
    old.exec(MIGRATIONS[1] as string);
    old.exec("PRAGMA user_version = 2");
    const ins = (id: string, repo: string) =>
      old.query("INSERT INTO sessions (id, repo_root, worktree_dir, branch, base, title, state, created_at, updated_at) VALUES ($id,$r,$w,$b,'base','','suspended',1,1)")
        .run({ $id: id, $r: repo, $w: `/wt/${id}`, $b: `maalem/${id}` });
    ins("s1", "/code/api");
    ins("s2", "/code/api"); // same repo twice -> one registry entry
    ins("s3", "/other/api"); // same folder name, other path -> unique name
    old.close();

    const store = new Store(dir);
    const repos = store.workspaces.listRepos();
    expect(repos.map((r) => r.name).sort()).toEqual(["api", "api-2"]);
    expect(repos).toHaveLength(2);
    const sessions = store.sessions.listSessions();
    expect(sessions.map((s) => s.cwd)).toEqual(["/wt/s1", "/wt/s2", "/wt/s3"]);
    const m1 = store.sessions.listMounts("s1");
    const m2 = store.sessions.listMounts("s2");
    expect(m1).toHaveLength(1);
    expect(m1[0]!.repo_id).toBe(m2[0]!.repo_id);
    expect(m1[0]!.worktree_dir).toBe("/wt/s1");
    store.close();
  });
});

describe("repos, tasks, mounts", () => {
  const store = new Store(tmp());
  store.workspaces.insertRepo({ id: "r1", name: "back", path: "/code/back", createdAt: 1 });
  store.workspaces.insertRepo({ id: "r2", name: "front", path: "/code/front", createdAt: 2 });

  test("repo name and path are unique", () => {
    expect(() => store.workspaces.insertRepo({ id: "r3", name: "back", path: "/x", createdAt: 3 })).toThrow();
    expect(() => store.workspaces.insertRepo({ id: "r4", name: "other", path: "/code/back", createdAt: 3 })).toThrow();
  });

  test("a task spans several repos and can be updated", () => {
    store.tasks.insertTask({ id: "t1", title: "Add login", description: "", status: "open", repoIds: ["r1", "r2", "r2"], createdAt: 1 });
    expect(store.tasks.listTasks()[0]!.repoIds.sort()).toEqual(["r1", "r2"]);
    store.tasks.updateTask("t1", { title: "Add SSO login", status: "done", repoIds: ["r1"] });
    const t = store.tasks.listTasks()[0]!;
    expect([t.title, t.status, t.repoIds]).toEqual(["Add SSO login", "done", ["r1"]]);
  });

  test("a session mounts several repos; mounted repos cannot be removed; task deletion detaches sessions", () => {
    store.sessions.insertSession(row("s1", { task_id: "t1", cwd: "/data/sessions/s1" }));
    store.sessions.insertMount("s1", { name: "back", repo_id: "r1", worktree_dir: "/data/sessions/s1/back", branch: "maalem/s1", base: "a" });
    store.sessions.insertMount("s1", { name: "front", repo_id: "r2", worktree_dir: "/data/sessions/s1/front", branch: "maalem/s1", base: "b" });
    expect(store.sessions.listMounts("s1").map((m) => m.name)).toEqual(["back", "front"]);
    expect(() => store.workspaces.deleteRepo("r1")).toThrow(); // still mounted
    store.tasks.deleteTask("t1");
    expect(store.sessions.listSessions()[0]!.task_id).toBeNull();
    store.sessions.deleteSession("s1"); // cascades to mounts
    expect(store.sessions.listMounts("s1")).toHaveLength(0);
    store.workspaces.deleteRepo("r1"); // now free
    expect(store.workspaces.listRepos().map((r) => r.name)).toEqual(["front"]);
  });
});
