import type { Database } from "bun:sqlite";
import path from "node:path";
import type { SessionState } from "@maalem/protocol";

export interface SessionRow {
  id: string;
  repo_root: string;
  worktree_dir: string;
  branch: string;
  base: string;
  title: string;
  state: SessionState;
  acp_session_id: string | null;
  mode: string | null;
  created_at: number;
  updated_at: number;
  /** Agent working directory (null only on rows written before v3: then it is worktree_dir). */
  cwd: string | null;
  task_id: string | null;
  created_by?: string | null;
  workspace_id?: string | null;
  /** Options chosen for this session, as JSON by config id. */
  config?: string | null;
  /** Id of the agent provider; null on rows from before extensions (Claude Code). */
  agent?: string | null;
  /** Sessions started together on the same prompt share a race id (see `race_keep`). */
  race_id?: string | null;
  /** Reviewer sessions: the session under review. */
  review_of?: string | null;
}

export interface MountRow {
  name: string;
  repo_id: string;
  worktree_dir: string;
  branch: string;
  base: string;
}


/** The columns of a session row that follow the event log: written in the same transaction as the event that changes them. */
export type SessionRowPatch = Partial<Pick<SessionRow, "title" | "state" | "acp_session_id" | "mode" | "config">>;

/** bun:sqlite wants named parameters prefixed with `$`. */
export function toParams(o: object): Record<string, string | number | null> {
  return Object.fromEntries(Object.entries(o).map(([k, v]) => [`$${k}`, v ?? null]));
}

/** What every repository holds: the database handle, and transactions. Each repository owns the tables of one aggregate. */
export abstract class Repo {
  constructor(protected readonly db: Database) {}

  /** Runs `fn` as one transaction: everything it writes lands, or nothing does. */
  protected transaction<T>(fn: () => T): T {
    return this.db.transaction(fn)();
  }
}

/** Safe directory-name form of a repo folder name (it becomes a path segment). */
export function repoNameFromPath(p: string): string {
  const base = path.basename(p).replace(/[^A-Za-z0-9._-]/g, "-").replace(/^[.-]+/, "");
  return base || "repo";
}
