import type { TaskInfo } from "@maalem/protocol";
import { Repo, toParams } from "./shared.js";

/** Tasks and their repository scope. */
export class TaskRepo extends Repo {
  setTaskWorkspace(id: string, workspaceId: string): void {
    this.db.query("UPDATE tasks SET workspace_id = $w WHERE id = $id").run({ $w: workspaceId, $id: id });
  }

  // ---- tasks
  insertTask(t: TaskInfo): void {
    this.db.transaction(() => {
      this.db.query("INSERT INTO tasks (id, title, description, status, created_at, workspace_id) VALUES ($id, $title, $description, $status, $createdAt, $workspaceId)").run(
        toParams({ id: t.id, title: t.title, description: t.description, status: t.status, createdAt: t.createdAt, workspaceId: t.workspaceId ?? null }),
      );
      this.setTaskRepos(t.id, t.repoIds);
    })();
  }

  updateTask(id: string, patch: Partial<Pick<TaskInfo, "title" | "description" | "status" | "repoIds">>): void {
    this.db.transaction(() => {
      for (const k of ["title", "description", "status"] as const) {
        if (patch[k] !== undefined) this.db.query(`UPDATE tasks SET ${k} = $v WHERE id = $id`).run({ $v: patch[k]!, $id: id });
      }
      if (patch.repoIds) this.setTaskRepos(id, patch.repoIds);
    })();
  }

  private setTaskRepos(taskId: string, repoIds: string[]): void {
    this.db.query("DELETE FROM task_repos WHERE task_id = $t").run({ $t: taskId });
    for (const r of new Set(repoIds)) this.db.query("INSERT INTO task_repos (task_id, repo_id) VALUES ($t, $r)").run({ $t: taskId, $r: r });
  }

  deleteTask(id: string): void {
    this.db.query("DELETE FROM tasks WHERE id = $id").run({ $id: id }); // sessions keep existing (task_id -> NULL)
  }

  /** The workspace a task belongs to (one indexed lookup: the scope filter asks it for every message about a task). */
  workspaceOf(taskId: string): string | undefined {
    const r = this.db.query("SELECT workspace_id FROM tasks WHERE id = $id").get({ $id: taskId }) as { workspace_id: string | null } | null;
    return r?.workspace_id ?? undefined;
  }

  listTasks(): TaskInfo[] {
    const rows = this.db.query("SELECT id, title, description, status, created_at, workspace_id FROM tasks ORDER BY created_at DESC").all() as {
      id: string; title: string; description: string; status: "open" | "done"; created_at: number; workspace_id: string | null;
    }[];
    const links = this.db.query("SELECT task_id, repo_id FROM task_repos").all() as { task_id: string; repo_id: string }[];
    return rows.map((r) => ({
      id: r.id, title: r.title, description: r.description, status: r.status, createdAt: r.created_at,
      ...(r.workspace_id ? { workspaceId: r.workspace_id } : {}),
      repoIds: links.filter((l) => l.task_id === r.id).map((l) => l.repo_id),
    }));
  }
}
