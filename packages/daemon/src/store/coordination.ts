import type { ContractVersion, HandoffInfo, HandoffStatus } from "@maalem/protocol";
import { Repo, toParams } from "./shared.js";

/** Shared contracts, handoffs between sessions and the inbox of messages waiting for a session. */
type HandoffRow = {
  id: string; task_id: string | null; workspace_id: string | null; kind: "message" | "contract"; from_session: string; to_session: string | null; text: string; summary: string;
  base_version: number | null; status: HandoffStatus; reason: string | null; created_at: number; decided_at: number | null; decided_by: string | null;
};

export class CoordinationRepo extends Repo {
  // ---- coordination
  contractVersions(taskId: string): ContractVersion[] {
    return (this.db.query("SELECT version, content, author, summary, created_at FROM contracts WHERE task_id = $t ORDER BY version").all({ $t: taskId }) as {
      version: number; content: string; author: string; summary: string; created_at: number;
    }[]).map((r) => ({ version: r.version, content: r.content, author: r.author, summary: r.summary, createdAt: r.created_at }));
  }

  /** Appends a version (never rewrites history) and returns it. */
  addContractVersion(taskId: string, content: string, author: string, summary: string): ContractVersion {
    return this.db.transaction(() => {
      const last = (this.db.query("SELECT COALESCE(MAX(version), 0) AS v FROM contracts WHERE task_id = $t").get({ $t: taskId }) as { v: number }).v;
      const v: ContractVersion = { version: last + 1, content, author, summary, createdAt: Date.now() };
      this.db.query("INSERT INTO contracts (task_id, version, content, author, summary, created_at) VALUES ($t, $version, $content, $author, $summary, $createdAt)").run(
        toParams({ t: taskId, ...v }),
      );
      return v;
    })();
  }

  insertHandoff(h: HandoffInfo): void {
    this.db
      .query(
        `INSERT INTO handoffs (id, task_id, workspace_id, kind, from_session, to_session, text, summary, base_version, status, created_at)
         VALUES ($id, $taskId, $workspaceId, $kind, $from, $to, $text, $summary, $baseVersion, $status, $createdAt)`,
      )
      .run(toParams(h));
  }

  getHandoff(id: string): HandoffInfo | undefined {
    const r = this.db.query("SELECT * FROM handoffs WHERE id = $id").get({ $id: id }) as HandoffRow | null;
    return r ? this.toHandoff(r) : undefined;
  }

  private toHandoff(r: HandoffRow): HandoffInfo {
    return {
      id: r.id, kind: r.kind, from: r.from_session,
      ...(r.task_id ? { taskId: r.task_id } : {}), ...(r.workspace_id ? { workspaceId: r.workspace_id } : {}), text: r.text, summary: r.summary, status: r.status, createdAt: r.created_at,
      ...(r.to_session ? { to: r.to_session } : {}),
      ...(r.base_version != null ? { baseVersion: r.base_version } : {}),
      ...(r.reason ? { reason: r.reason } : {}),
      ...(r.decided_at != null ? { decidedAt: r.decided_at } : {}),
      ...(r.decided_by ? { decidedBy: r.decided_by } : {}),
    };
  }

  /** Pending ones, plus the most recent decided ones (the UI shows a short history). */
  listHandoffs(): HandoffInfo[] {
    const rows = this.db
      .query(
        `SELECT * FROM handoffs WHERE status = 'pending'
         UNION ALL SELECT * FROM (SELECT * FROM handoffs WHERE status != 'pending' ORDER BY decided_at DESC LIMIT 100)
         ORDER BY created_at`,
      )
      .all() as HandoffRow[];
    return rows.map((r) => this.toHandoff(r));
  }

  pendingHandoffCount(fromSession: string): number {
    return (this.db.query("SELECT COUNT(*) AS n FROM handoffs WHERE from_session = $s AND status = 'pending'").get({ $s: fromSession }) as { n: number }).n;
  }

  /** Only a pending handoff can be decided, exactly once. Returns false if it already was. */
  decideHandoff(id: string, status: "approved" | "rejected", text: string | undefined, reason: string | undefined, by?: string): boolean {
    return (
      this.db
        .query("UPDATE handoffs SET status = $status, text = COALESCE($text, text), reason = $reason, decided_at = $at, decided_by = $by WHERE id = $id AND status = 'pending'")
        .run({ $status: status, $text: text ?? null, $reason: reason ?? null, $at: Date.now(), $id: id, $by: by ?? null }).changes === 1
    );
  }

  addInbox(id: string, sessionId: string, text: string, source: string): void {
    this.db.query("INSERT INTO inbox (id, session_id, text, source, created_at) VALUES ($id, $s, $text, $source, $at)").run({ $id: id, $s: sessionId, $text: text, $source: source, $at: Date.now() });
  }

  pendingInbox(sessionId: string): { id: string; text: string; source: string }[] {
    return this.db.query("SELECT id, text, source FROM inbox WHERE session_id = $s AND delivered_at IS NULL ORDER BY created_at, rowid").all({ $s: sessionId }) as { id: string; text: string; source: string }[];
  }

  markInboxDelivered(ids: string[]): void {
    this.db.transaction(() => {
      for (const id of ids) this.db.query("UPDATE inbox SET delivered_at = $at WHERE id = $id").run({ $at: Date.now(), $id: id });
    })();
  }
}
