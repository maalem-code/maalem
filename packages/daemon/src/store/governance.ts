import type { ApprovalRule, CheckDef, LinkEnd, LinkKind, Recipe, SessionLink } from "@maalem/protocol";
import { Repo } from "./shared.js";

/** What a workspace admin configures: checks, approval rules, recipes, session links. */
export class GovernanceRepo extends Repo {
  listChecks(): CheckDef[] {
    const rows = this.db.query("SELECT * FROM workspace_checks ORDER BY created_at, id").all() as { id: string; workspace_id: string; name: string; command: string; created_by: string | null; created_at: number }[];
    return rows.map((r) => ({ id: r.id, workspaceId: r.workspace_id, name: r.name, command: r.command, createdAt: r.created_at, ...(r.created_by ? { createdBy: r.created_by } : {}) }));
  }

  addCheck(c: CheckDef): void {
    this.db.query("INSERT INTO workspace_checks (id, workspace_id, name, command, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)").run(c.id, c.workspaceId, c.name, c.command, c.createdBy ?? null, c.createdAt);
  }

  deleteCheck(id: string): void {
    this.db.query("DELETE FROM workspace_checks WHERE id = ?").run(id);
  }

  listRules(): ApprovalRule[] {
    const rows = this.db.query("SELECT * FROM approval_rules ORDER BY created_at, id").all() as { id: string; workspace_id: string; tool: string; scope: string; action: string; note: string | null; created_by: string | null; created_at: number }[];
    return rows.map((r) => ({ id: r.id, workspaceId: r.workspace_id, tool: r.tool as ApprovalRule["tool"], scope: r.scope as ApprovalRule["scope"], action: r.action as ApprovalRule["action"], createdAt: r.created_at, ...(r.note ? { note: r.note } : {}), ...(r.created_by ? { createdBy: r.created_by } : {}) }));
  }

  addRule(r: ApprovalRule): void {
    this.db.query("INSERT INTO approval_rules (id, workspace_id, tool, scope, action, note, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(r.id, r.workspaceId, r.tool, r.scope, r.action, r.note ?? null, r.createdBy ?? null, r.createdAt);
  }

  deleteRule(id: string): void {
    this.db.query("DELETE FROM approval_rules WHERE id = ?").run(id);
  }

  listRecipes(): Recipe[] {
    const rows = this.db.query("SELECT * FROM recipes ORDER BY name COLLATE NOCASE, id").all() as Record<string, string | number | null>[];
    return rows.map((r) => ({
      id: r.id as string, workspaceId: r.workspace_id as string, name: r.name as string, createdAt: r.created_at as number,
      ...(r.description ? { description: r.description as string } : {}), ...(r.agent ? { agent: r.agent as string } : {}), ...(r.model ? { model: r.model as string } : {}),
      ...(r.mode ? { mode: r.mode as string } : {}), ...(r.prompt ? { prompt: r.prompt as string } : {}), ...(r.task_title ? { taskTitle: r.task_title as string } : {}), ...(r.created_by ? { createdBy: r.created_by as string } : {}),
    }));
  }

  addRecipe(r: Recipe): void {
    this.db.query("INSERT INTO recipes (id, workspace_id, name, description, agent, model, mode, prompt, task_title, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(r.id, r.workspaceId, r.name, r.description ?? null, r.agent ?? null, r.model ?? null, r.mode ?? null, r.prompt ?? null, r.taskTitle ?? null, r.createdBy ?? null, r.createdAt);
  }

  deleteRecipe(id: string): void {
    this.db.query("DELETE FROM recipes WHERE id = ?").run(id);
  }

  listLinks(): SessionLink[] {
    const end = (kind: string, agent: string | null, ref: string): LinkEnd => (kind === "maalem" ? { kind: "maalem", id: ref } : { kind: "external", agent: agent ?? "", id: ref });
    const rows = this.db.query("SELECT * FROM session_links ORDER BY created_at, id").all() as Record<string, string | number | null>[];
    return rows.map((r) => ({
      id: r.id as string, workspaceId: r.workspace_id as string, kind: r.kind as LinkKind, createdAt: r.created_at as number,
      from: end(r.from_kind as string, r.from_agent as string | null, r.from_ref as string), to: end(r.to_kind as string, r.to_agent as string | null, r.to_ref as string),
      ...(r.note ? { note: r.note as string } : {}), ...(r.created_by ? { createdBy: r.created_by as string } : {}),
    }));
  }

  addLink(l: SessionLink): void {
    const a = (e: LinkEnd) => (e.kind === "external" ? e.agent : null);
    this.db.query("INSERT INTO session_links (id, workspace_id, from_kind, from_agent, from_ref, to_kind, to_agent, to_ref, kind, note, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(l.id, l.workspaceId, l.from.kind, a(l.from), l.from.id, l.to.kind, a(l.to), l.to.id, l.kind, l.note ?? null, l.createdBy ?? null, l.createdAt);
  }

  deleteLink(id: string): void {
    this.db.query("DELETE FROM session_links WHERE id = ?").run(id);
  }
}
