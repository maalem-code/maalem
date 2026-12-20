import type { RepoInfo, WorkspaceInfo } from "@maalem/protocol";
import { Repo, toParams } from "./shared.js";

/** The repository registry and the workspaces that group repositories. */
export class WorkspaceRepo extends Repo {
  // ---- repositories
  insertRepo(r: RepoInfo): void {
    this.db.query("INSERT INTO repos (id, name, path, created_at) VALUES ($id, $name, $path, $createdAt)").run(toParams(r));
  }

  listRepos(): RepoInfo[] {
    return (this.db.query("SELECT id, name, path, created_at FROM repos ORDER BY name").all() as { id: string; name: string; path: string; created_at: number }[]).map(
      (r) => ({ id: r.id, name: r.name, path: r.path, createdAt: r.created_at }),
    );
  }

  /** Throws if a session still mounts the repo (foreign key). */
  deleteRepo(id: string): void {
    this.db.query("DELETE FROM repos WHERE id = $id").run({ $id: id });
  }

  // ---- workspaces
  insertWorkspace(w: { id: string; name: string; createdAt: number }): void {
    this.db.query("INSERT INTO workspaces (id, name, created_at) VALUES ($id, $name, $createdAt)").run(toParams(w));
  }

  renameWorkspace(id: string, name: string): void {
    this.db.query("UPDATE workspaces SET name = $name WHERE id = $id").run({ $name: name, $id: id });
  }

  /** Rules, checks, recipes, links and repository links go with it (foreign keys); refused while sessions or tasks remain (trigger). All or nothing. */
  deleteWorkspace(id: string): void {
    this.transaction(() => {
      this.db.query("DELETE FROM settings WHERE scope = 'workspace' AND owner = ?").run(id);
      this.db.query("DELETE FROM workspaces WHERE id = $id").run({ $id: id });
    });
  }

  addWorkspaceRepo(id: string, repoId: string): void {
    this.db.query("INSERT OR IGNORE INTO workspace_repos (workspace_id, repo_id) VALUES ($w, $r)").run({ $w: id, $r: repoId });
  }

  removeWorkspaceRepo(id: string, repoId: string): void {
    this.db.query("DELETE FROM workspace_repos WHERE workspace_id = $w AND repo_id = $r").run({ $w: id, $r: repoId });
  }

  listWorkspaces(): WorkspaceInfo[] {
    const rows = this.db.query("SELECT id, name, created_at FROM workspaces ORDER BY created_at").all() as { id: string; name: string; created_at: number }[];
    const links = this.db.query("SELECT workspace_id, repo_id FROM workspace_repos").all() as { workspace_id: string; repo_id: string }[];
    const order = new Map(this.listRepos().map((r, i) => [r.id, i]));
    return rows.map((r) => ({
      id: r.id, name: r.name, createdAt: r.created_at,
      repoIds: links.filter((l) => l.workspace_id === r.id).map((l) => l.repo_id).sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0)),
    }));
  }
}
