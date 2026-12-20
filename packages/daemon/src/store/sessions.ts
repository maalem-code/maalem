import type { DeliveryState } from "@maalem/protocol";
import { Repo, toParams, type SessionRow, type MountRow } from "./shared.js";

/** A session, its worktrees (mounts), its place in a task and its delivery state. */
export class SessionRepo extends Repo {
  /** A new session and its mounts, or neither. */
  createSession(r: SessionRow, mounts: MountRow[]): void {
    this.transaction(() => {
      this.insertSession(r);
      for (const m of mounts) this.insertMount(r.id, m);
    });
  }

  insertSession(r: SessionRow): void {
    this.db
      .query(
        `INSERT INTO sessions (id, repo_root, worktree_dir, branch, base, title, state, acp_session_id, mode, created_at, updated_at, cwd, task_id, created_by, workspace_id, agent, race_id, review_of)
         VALUES ($id, $repo_root, $worktree_dir, $branch, $base, $title, $state, $acp_session_id, $mode, $created_at, $updated_at, $cwd, $task_id, $created_by, $workspace_id, $agent, $race_id, $review_of)`,
      )
      .run(toParams({ created_by: null, workspace_id: null, agent: null, race_id: null, review_of: null, ...r }));
    if (r.task_id) this.setSessionTask(r.id, r.task_id);
  }

  clearRace(id: string): void {
    this.db.query("UPDATE sessions SET race_id = NULL WHERE id = ?").run(id);
  }

  updateSession(id: string, patch: Partial<Pick<SessionRow, "title" | "state" | "acp_session_id" | "mode">>): void {
    const keys = Object.keys(patch) as (keyof typeof patch)[];
    if (!keys.length) return;
    const sets = keys.map((k) => `${k} = $${k}`).join(", ");
    this.db
      .query(`UPDATE sessions SET ${sets}, updated_at = $updated_at WHERE id = $id`)
      .run(toParams({ ...patch, id, updated_at: Date.now() }));
  }

  /** A session joining a task lands last by default. */
  setSessionTask(id: string, taskId: string | null): void {
    this.db.transaction(() => {
      this.db.query("UPDATE sessions SET task_id = $t, task_rank = COALESCE((SELECT MAX(task_rank) + 1 FROM sessions WHERE task_id = $t), 0) WHERE id = $id").run({ $t: taskId, $id: id });
    })();
  }

  /** Ranks follow the given order; sessions not listed keep their relative order after the listed ones. */
  setTaskOrder(taskId: string, order: string[]): void {
    this.db.transaction(() => {
      const rest = (this.db.query("SELECT id FROM sessions WHERE task_id = $t ORDER BY task_rank, created_at").all({ $t: taskId }) as { id: string }[]).map((r) => r.id).filter((i) => !order.includes(i));
      const all = [...order, ...rest];
      all.forEach((sid, i) => this.db.query("UPDATE sessions SET task_rank = $r WHERE id = $id AND task_id = $t").run({ $r: i, $id: sid, $t: taskId }));
    })();
  }

  taskRanks(taskId: string): Map<string, number> {
    const rows = this.db.query("SELECT id FROM sessions WHERE task_id = $t ORDER BY task_rank, created_at").all({ $t: taskId }) as { id: string }[];
    return new Map(rows.map((r, i) => [r.id, i]));
  }

  getDelivery(sessionId: string, mount: string): { state: DeliveryState; remote?: string; prUrl?: string; mergedInto?: string } {
    const r = this.db.query("SELECT state, remote, pr_url, merged_into FROM deliveries WHERE session_id = $s AND mount = $m").get({ $s: sessionId, $m: mount }) as
      | { state: DeliveryState; remote: string | null; pr_url: string | null; merged_into: string | null }
      | null;
    if (!r) return { state: "open" };
    return { state: r.state, ...(r.remote ? { remote: r.remote } : {}), ...(r.pr_url ? { prUrl: r.pr_url } : {}), ...(r.merged_into ? { mergedInto: r.merged_into } : {}) };
  }

  setDelivery(sessionId: string, mount: string, d: { state: DeliveryState; remote?: string; prUrl?: string; mergedInto?: string }): void {
    this.db
      .query(
        `INSERT INTO deliveries (session_id, mount, state, remote, pr_url, merged_into, updated_at) VALUES ($s, $m, $state, $remote, $pr, $into, $at)
         ON CONFLICT (session_id, mount) DO UPDATE SET state = $state, remote = COALESCE($remote, remote), pr_url = COALESCE($pr, pr_url), merged_into = COALESCE($into, merged_into), updated_at = $at`,
      )
      .run({ $s: sessionId, $m: mount, $state: d.state, $remote: d.remote ?? null, $pr: d.prUrl ?? null, $into: d.mergedInto ?? null, $at: Date.now() });
  }

  setSessionWorkspace(id: string, workspaceId: string): void {
    this.db.query("UPDATE sessions SET workspace_id = $w WHERE id = $id").run({ $w: workspaceId, $id: id });
  }

  // ---- mounts (one worktree per repo per session)
  insertMount(sessionId: string, m: MountRow): void {
    this.db
      .query("INSERT INTO mounts (session_id, name, repo_id, worktree_dir, branch, base) VALUES ($sessionId, $name, $repo_id, $worktree_dir, $branch, $base)")
      .run(toParams({ sessionId, ...m }));
  }

  listMounts(sessionId: string): MountRow[] {
    return this.db.query("SELECT name, repo_id, worktree_dir, branch, base FROM mounts WHERE session_id = $s ORDER BY name").all({ $s: sessionId }) as MountRow[];
  }

  deleteSession(id: string): void {
    this.transaction(() => {
      this.db.query("DELETE FROM sessions WHERE id = $id").run({ $id: id }); // events cascade
      this.db.query("DELETE FROM session_links WHERE (from_kind = 'maalem' AND from_ref = ?1) OR (to_kind = 'maalem' AND to_ref = ?1)").run(id);
    });
  }

  listSessions(): SessionRow[] {
    return this.db.query("SELECT * FROM sessions ORDER BY created_at").all() as SessionRow[];
  }
}
