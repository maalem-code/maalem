import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { HandoffInfo } from "@maalem/protocol";
import { Store, type SessionRow } from "../store.js";

const store = () => {
  const s = new Store(mkdtempSync(path.join(os.tmpdir(), "maalem-lookups-")));
  s.workspaces.insertWorkspace({ id: "w1", name: "w1", createdAt: 1 });
  return s;
};
const row = (id: string): SessionRow => ({ id, repo_root: `/r/${id}`, worktree_dir: `/w/${id}`, branch: `maalem/${id}`, base: "abc", title: "", state: "idle", acp_session_id: null, mode: null, created_at: 1, updated_at: 1, cwd: null, task_id: null });
const handoff = (id: string, o: Partial<HandoffInfo> = {}): HandoffInfo => ({ id, kind: "message", from: "s1", text: "hi", summary: "", status: "pending", createdAt: 1, ...o });

describe("single-row lookups used on hot paths", () => {
  test("a task's workspace, and nothing for an unknown or unscoped task", () => {
    const s = store();
    s.tasks.insertTask({ id: "t1", title: "t", description: "", status: "open", createdAt: 1, repoIds: [], workspaceId: "w1" });
    s.tasks.insertTask({ id: "t2", title: "old", description: "", status: "open", createdAt: 2, repoIds: [] });
    expect(s.tasks.workspaceOf("t1")).toBe("w1");
    expect(s.tasks.workspaceOf("t2")).toBeUndefined();
    expect(s.tasks.workspaceOf("nope")).toBeUndefined();
    // the same answer the full listing gives
    for (const t of s.tasks.listTasks()) expect(s.tasks.workspaceOf(t.id)).toBe(t.workspaceId);
  });

  test("a handoff by id, with its optional fields, also when it fell out of the recent list", () => {
    const s = store();
    s.sessions.insertSession(row("s1"));
    s.sessions.insertSession(row("s2"));
    s.coordination.insertHandoff(handoff("h0", { to: "s2", baseVersion: 3 }));
    s.coordination.decideHandoff("h0", "approved", undefined, "ok", "u1");
    for (let i = 1; i <= 120; i++) {
      s.coordination.insertHandoff(handoff(`d${i}`));
      s.coordination.decideHandoff(`d${i}`, "rejected", undefined, undefined, "u1");
    }
    // make h0 the oldest decision, as the list orders decided ones by decision time
    (s.coordination as unknown as { db: { query(q: string): { run(): void } } }).db.query("UPDATE handoffs SET decided_at = 1 WHERE id = 'h0'").run();
    expect(s.coordination.listHandoffs().some((h) => h.id === "h0")).toBe(false); // cut off by the cap on decided ones
    expect(s.coordination.getHandoff("h0")).toMatchObject({ id: "h0", status: "approved", decidedBy: "u1", reason: "ok", to: "s2", baseVersion: 3 });
    expect(s.coordination.getHandoff("nope")).toBeUndefined();
  });
});
