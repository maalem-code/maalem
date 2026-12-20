import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { MIGRATIONS, type MountRow, type SessionRow, Store } from "./store.js";

const tmp = () => mkdtempSync(path.join(os.tmpdir(), "maalem-store-"));
const session = (id: string, workspace?: string): SessionRow => ({
  id, repo_root: "/r", worktree_dir: `/wt/${id}`, branch: `b-${id}`, base: "base", title: "", state: "idle", acp_session_id: null, mode: null,
  created_at: 1, updated_at: 1, cwd: `/wt/${id}`, task_id: null, ...(workspace ? { workspace_id: workspace } : {}),
});
const mount = (repo: string): MountRow => ({ name: "m", repo_id: repo, worktree_dir: "/wt", branch: "b", base: "base" });
const rule = (id: string, workspaceId: string) => ({ id, workspaceId, tool: "read" as const, scope: "worktree" as const, action: "allow" as const, createdAt: 1 });

function fresh() {
  const store = new Store(tmp());
  store.workspaces.insertRepo({ id: "r1", name: "r", path: "/r", createdAt: 1 });
  store.workspaces.insertWorkspace({ id: "w1", name: "one", createdAt: 1 });
  return store;
}

describe("session creation is all or nothing", () => {
  test("a mount that cannot be stored leaves no session row", () => {
    const store = fresh();
    expect(() => store.sessions.createSession(session("s1", "w1"), [mount("r1"), mount("unknown-repo")])).toThrow();
    expect(store.sessions.listSessions()).toEqual([]);
    store.sessions.createSession(session("s2", "w1"), [mount("r1")]);
    expect(store.sessions.listSessions().map((s) => s.id)).toEqual(["s2"]);
    expect(store.sessions.listMounts("s2")).toHaveLength(1);
    store.close();
  });
});

describe("workspace integrity", () => {
  test("a session or task cannot point at a workspace that does not exist", () => {
    const store = fresh();
    expect(() => store.sessions.createSession(session("s1", "nope"), [mount("r1")])).toThrow(/unknown workspace/);
    expect(() => store.tasks.insertTask({ id: "t1", title: "t", description: "", status: "open", repoIds: [], createdAt: 1, workspaceId: "nope" })).toThrow(/unknown workspace/);
    store.close();
  });

  test("a workspace with sessions or tasks cannot be deleted, and nothing is half-deleted", () => {
    const store = fresh();
    store.governance.addRule(rule("x", "w1"));
    store.sessions.createSession(session("s1", "w1"), [mount("r1")]);
    expect(() => store.workspaces.deleteWorkspace("w1")).toThrow(/still has sessions or tasks/);
    expect(store.governance.listRules()).toHaveLength(1);
    expect(store.workspaces.listWorkspaces()).toHaveLength(1);
    store.close();
  });

  test("deleting an empty workspace takes its rules, checks and settings with it", () => {
    const store = fresh();
    store.governance.addRule(rule("x", "w1"));
    store.governance.addCheck({ id: "c", workspaceId: "w1", name: "t", command: "true", createdAt: 1 });
    store.settings.setSetting("workspace", "w1", "checks.requireForMerge", true);
    store.workspaces.deleteWorkspace("w1");
    expect(store.governance.listRules()).toEqual([]);
    expect(store.governance.listChecks()).toEqual([]);
    expect(store.settings.settingsOf("workspace", "w1")).toEqual({});
    expect(() => store.governance.addRule(rule("y", "w1"))).toThrow();
    store.close();
  });
});

describe("migration v17", () => {
  test("rows of a workspace that no longer exists are dropped, the others survive", () => {
    const dir = tmp();
    const old = new Database(path.join(dir, "maalem.db"), { create: true });
    old.exec("PRAGMA foreign_keys = ON;");
    for (let v = 0; v < 16; v++) {
      const m = MIGRATIONS[v]!;
      if (typeof m === "string") old.exec(m);
      else m(old);
    }
    old.exec("PRAGMA user_version = 16");
    old.query("INSERT INTO workspaces (id, name, created_at) VALUES ('w1', 'one', 1)").run();
    const addRule = (id: string, w: string) => old.query("INSERT INTO approval_rules (id, workspace_id, tool, scope, action, created_at) VALUES (?, ?, 'read', 'worktree', 'allow', 1)").run(id, w);
    addRule("kept", "w1");
    addRule("orphan", "gone");
    old.close();
    const store = new Store(dir);
    expect(store.governance.listRules().map((r) => r.id)).toEqual(["kept"]);
    expect(() => store.governance.addRule(rule("z", "gone"))).toThrow();
    store.close();
  });
});
