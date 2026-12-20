import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { SessionLink } from "@maalem/protocol";
import { scopeMessage } from "./scope.js";
import { MIGRATIONS, Store, type SessionRow } from "./store.js";

const store = () => {
  const s = new Store(mkdtempSync(path.join(os.tmpdir(), "maalem-links-")));
  for (const id of ["w1", "w2"]) s.workspaces.insertWorkspace({ id, name: id, createdAt: 1 }); // links belong to a workspace that exists
  return s;
};
const row = (id: string): SessionRow => ({ id, repo_root: `/r/${id}`, worktree_dir: `/w/${id}`, branch: `maalem/${id}`, base: "abc", title: "", state: "idle", acp_session_id: null, mode: null, created_at: 1, updated_at: 1, cwd: null, task_id: null });
const link = (id: string, o: Partial<SessionLink> = {}): SessionLink => ({ id, workspaceId: "w1", from: { kind: "maalem", id: "s1" }, to: { kind: "external", agent: "claude-code", id: "abc-123" }, kind: "continues", createdAt: 1, ...o });

describe("session links", () => {
  test("round-trip, both kinds of end, optional fields", () => {
    const s = store();
    s.governance.addLink(link("l1", { note: "same feature", createdBy: "u1" }));
    s.governance.addLink(link("l2", { from: { kind: "maalem", id: "s1" }, to: { kind: "maalem", id: "s2" }, kind: "related" }));
    const [a, b] = s.governance.listLinks();
    expect(a).toEqual(link("l1", { note: "same feature", createdBy: "u1" }));
    expect(b).toEqual(link("l2", { to: { kind: "maalem", id: "s2" }, kind: "related" }));
  });
  test("removing a session removes its links (either end), the others stay", () => {
    const s = store();
    s.sessions.insertSession(row("s1"));
    s.sessions.insertSession(row("s2"));
    s.governance.addLink(link("l1"));
    s.governance.addLink(link("l2", { from: { kind: "maalem", id: "s2" }, to: { kind: "maalem", id: "s1" } }));
    s.governance.addLink(link("l3", { from: { kind: "maalem", id: "s2" }, to: { kind: "external", agent: "claude-code", id: "x" } }));
    s.sessions.deleteSession("s1");
    expect(s.governance.listLinks().map((l) => l.id)).toEqual(["l3"]);
  });
  test("an external session whose id equals a Maalem session id is not mistaken for it", () => {
    const s = store();
    s.sessions.insertSession(row("s1"));
    s.governance.addLink(link("l1", { from: { kind: "maalem", id: "s9" }, to: { kind: "external", agent: "claude-code", id: "s1" } }));
    s.sessions.deleteSession("s1");
    expect(s.governance.listLinks()).toHaveLength(1);
  });
  test("pages only get their workspace's links, and a link can be deleted", () => {
    const s = store();
    s.governance.addLink(link("l1"));
    s.governance.addLink(link("l2", { workspaceId: "w2" }));
    const seen = scopeMessage({ t: "links", list: s.governance.listLinks() }, "w1", { sessionWorkspace: () => undefined, taskWorkspace: () => undefined });
    expect(seen && seen.t === "links" && seen.list.map((l) => l.id)).toEqual(["l1"]);
    s.governance.deleteLink("l1");
    expect(s.governance.listLinks().map((l) => l.id)).toEqual(["l2"]);
  });
});

describe("migration v16 (handoffs without a task)", () => {
  test("existing proposals keep their data and gain their task's workspace; new ones may have no task", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "maalem-v16-"));
    const old = new Database(path.join(dir, "maalem.db"), { create: true });
    old.exec("PRAGMA foreign_keys = ON;");
    MIGRATIONS.slice(0, 15).forEach((m) => (typeof m === "string" ? old.exec(m) : m(old)));
    old.exec("PRAGMA user_version = 15");
    old.exec("INSERT INTO tasks (id, title, description, status, created_at, workspace_id) VALUES ('t1', 'T', '', 'open', 1, 'w1')");
    old.exec("INSERT INTO sessions (id, repo_root, worktree_dir, branch, base, title, state, created_at, updated_at) VALUES ('a', '/r', '/w', 'b', 'x', '', 'idle', 1, 1), ('b', '/r', '/w', 'b', 'x', '', 'idle', 1, 1)");
    old.exec("INSERT INTO handoffs (id, task_id, kind, from_session, to_session, text, created_at) VALUES ('h1', 't1', 'message', 'a', 'b', 'hello', 5)");
    old.close();
    const s = new Store(dir);
    expect(s.coordination.listHandoffs()).toEqual([{ id: "h1", taskId: "t1", workspaceId: "w1", kind: "message", from: "a", to: "b", text: "hello", summary: "", status: "pending", createdAt: 5 }]);
    s.coordination.insertHandoff({ id: "h2", workspaceId: "w1", kind: "message", from: "a", to: "b", text: "no task", summary: "", status: "pending", createdAt: 6 });
    expect(s.coordination.listHandoffs().find((h) => h.id === "h2")).toMatchObject({ workspaceId: "w1", text: "no task" });
    expect(s.coordination.listHandoffs().find((h) => h.id === "h2")!.taskId).toBeUndefined();
  });
});
