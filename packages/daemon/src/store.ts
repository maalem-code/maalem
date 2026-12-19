import { Database } from "bun:sqlite";
import { existsSync, mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import type { ApprovalRule, CheckDef, LinkEnd, LinkKind, Recipe, SessionLink, CommentStatus, Role, UserInfo, ContractVersion, DeliveryState, HandoffInfo, HandoffStatus, RepoInfo, ReviewComment, SessionEvent, SessionState, TaskInfo, WorkspaceInfo } from "@maalem/protocol";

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

// Versioned migrations: never edit an applied one, append a new entry.
type Migration = string | ((db: Database) => void);
export const MIGRATIONS: Migration[] = [
  /* v1 */ `
  CREATE TABLE sessions (
    id             TEXT PRIMARY KEY,
    repo_root      TEXT NOT NULL,
    worktree_dir   TEXT NOT NULL,
    branch         TEXT NOT NULL,
    base           TEXT NOT NULL,
    title          TEXT NOT NULL DEFAULT '',
    state          TEXT NOT NULL,
    acp_session_id TEXT,
    mode           TEXT,
    created_at     INTEGER NOT NULL,
    updated_at     INTEGER NOT NULL
  );
  CREATE TABLE events (
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    seq        INTEGER NOT NULL,
    ts         INTEGER NOT NULL,
    kind       TEXT NOT NULL,
    data       TEXT NOT NULL,
    PRIMARY KEY (session_id, seq)
  ) WITHOUT ROWID;
  `,
  /* v2 */ `
  CREATE TABLE comments (
    id         TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    path       TEXT NOT NULL,
    side       TEXT NOT NULL CHECK (side IN ('old','new')),
    line       INTEGER NOT NULL,
    line_text  TEXT NOT NULL,
    text       TEXT NOT NULL,
    status     TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','sent','resolved')),
    created_at INTEGER NOT NULL,
    sent_at    INTEGER
  );
  CREATE INDEX comments_by_session ON comments (session_id, created_at);
  `,
  /* v3: repository registry, tasks, several worktrees ("mounts") per session.
     sessions.repo_root/worktree_dir/branch/base are kept (NOT NULL) and hold the first mount; mounts are the truth. */
  (db) => {
    db.exec(`
    CREATE TABLE repos (
      id         TEXT PRIMARY KEY,
      name       TEXT NOT NULL UNIQUE,
      path       TEXT NOT NULL UNIQUE,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE tasks (
      id          TEXT PRIMARY KEY,
      title       TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      status      TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','done')),
      created_at  INTEGER NOT NULL
    );
    CREATE TABLE task_repos (
      task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      repo_id TEXT NOT NULL REFERENCES repos(id) ON DELETE CASCADE,
      PRIMARY KEY (task_id, repo_id)
    ) WITHOUT ROWID;
    CREATE TABLE mounts (
      session_id   TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
      name         TEXT NOT NULL,
      repo_id      TEXT NOT NULL REFERENCES repos(id),
      worktree_dir TEXT NOT NULL,
      branch       TEXT NOT NULL,
      base         TEXT NOT NULL,
      PRIMARY KEY (session_id, name)
    ) WITHOUT ROWID;
    ALTER TABLE sessions ADD COLUMN cwd TEXT;
    ALTER TABLE sessions ADD COLUMN task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL;
    `);
    // Existing single-repo sessions become one registered repo + one mount each.
    const rows = db.query("SELECT id, repo_root, worktree_dir, branch, base, created_at FROM sessions ORDER BY created_at").all() as {
      id: string; repo_root: string; worktree_dir: string; branch: string; base: string; created_at: number;
    }[];
    const byPath = new Map<string, { id: string; name: string }>();
    const names = new Set<string>();
    for (const r of rows) {
      let repo = byPath.get(r.repo_root);
      if (!repo) {
        const base = repoNameFromPath(r.repo_root);
        let name = base;
        for (let i = 2; names.has(name); i++) name = `${base}-${i}`;
        names.add(name);
        repo = { id: crypto.randomUUID().slice(0, 8), name };
        byPath.set(r.repo_root, repo);
        db.query("INSERT INTO repos (id, name, path, created_at) VALUES ($id, $name, $path, $at)").run({ $id: repo.id, $name: name, $path: r.repo_root, $at: r.created_at });
      }
      db.query("INSERT INTO mounts (session_id, name, repo_id, worktree_dir, branch, base) VALUES ($s, $n, $r, $w, $b, $base)").run({
        $s: r.id, $n: repo.name, $r: repo.id, $w: r.worktree_dir, $b: r.branch, $base: r.base,
      });
      db.query("UPDATE sessions SET cwd = worktree_dir WHERE id = $s").run({ $s: r.id });
    }
  },
  /* v4: coordination between the sessions of a task. */
  `
  CREATE TABLE contracts (
    task_id    TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    version    INTEGER NOT NULL,
    content    TEXT NOT NULL,
    author     TEXT NOT NULL,
    summary    TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    PRIMARY KEY (task_id, version)
  ) WITHOUT ROWID;
  CREATE TABLE handoffs (
    id           TEXT PRIMARY KEY,
    task_id      TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    kind         TEXT NOT NULL CHECK (kind IN ('message','contract')),
    from_session TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    to_session   TEXT REFERENCES sessions(id) ON DELETE CASCADE,
    text         TEXT NOT NULL,
    summary      TEXT NOT NULL DEFAULT '',
    base_version INTEGER,
    status       TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
    reason       TEXT,
    created_at   INTEGER NOT NULL,
    decided_at   INTEGER
  );
  CREATE INDEX handoffs_by_task ON handoffs (task_id, created_at);
  CREATE TABLE inbox (
    id           TEXT PRIMARY KEY,
    session_id   TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    text         TEXT NOT NULL,
    source       TEXT NOT NULL,
    created_at   INTEGER NOT NULL,
    delivered_at INTEGER
  );
  CREATE INDEX inbox_pending ON inbox (session_id, delivered_at);
  `,
  /* v5: delivery of a task (order of its sessions, what happened to each repository). */
  `
  ALTER TABLE sessions ADD COLUMN task_rank INTEGER NOT NULL DEFAULT 0;
  CREATE TABLE deliveries (
    session_id    TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    mount         TEXT NOT NULL,
    state         TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open','pushed','pr','merged')),
    remote        TEXT,
    pr_url        TEXT,
    merged_into   TEXT,
    updated_at    INTEGER NOT NULL,
    PRIMARY KEY (session_id, mount)
  ) WITHOUT ROWID;
  `,
  /* v6: accounts and authorship. Tokens are stored hashed (they are 256-bit random, so a plain SHA-256 is enough). */
  `
  CREATE TABLE users (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL COLLATE NOCASE,
    email       TEXT,
    role        TEXT NOT NULL CHECK (role IN ('admin','member')),
    token_hash  TEXT NOT NULL UNIQUE,
    created_at  INTEGER NOT NULL,
    revoked_at  INTEGER,
    last_seen   INTEGER
  );
  CREATE UNIQUE INDEX users_name_active ON users(name) WHERE revoked_at IS NULL;
  ALTER TABLE sessions ADD COLUMN created_by TEXT;
  ALTER TABLE comments ADD COLUMN author TEXT;
  ALTER TABLE handoffs ADD COLUMN decided_by TEXT;
  `,
  // v7: workspaces = named sets of repositories; sessions and tasks belong to one
  `
  CREATE TABLE workspaces (
    id         TEXT PRIMARY KEY,
    name       TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE workspace_repos (
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    repo_id      TEXT NOT NULL REFERENCES repos(id) ON DELETE CASCADE,
    PRIMARY KEY (workspace_id, repo_id)
  );
  ALTER TABLE sessions ADD COLUMN workspace_id TEXT;
  ALTER TABLE tasks ADD COLUMN workspace_id TEXT;
  `,
  // v8: sessions remember which agent runs them
  `
  ALTER TABLE sessions ADD COLUMN agent TEXT;
  `,
  // v9: settings. owner = '' (application), a user id (user) or a workspace id (workspace)
  `
  CREATE TABLE settings (
    scope TEXT NOT NULL,
    owner TEXT NOT NULL,
    key TEXT NOT NULL,
    value TEXT NOT NULL,
    PRIMARY KEY (scope, owner, key)
  );
  `,
  // v10: approval rules per workspace
  `
  CREATE TABLE approval_rules (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    tool TEXT NOT NULL,
    scope TEXT NOT NULL,
    action TEXT NOT NULL,
    note TEXT,
    created_by TEXT,
    created_at INTEGER NOT NULL
  );
  `,
  // v11: checks per workspace
  `
  CREATE TABLE workspace_checks (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    name TEXT NOT NULL,
    command TEXT NOT NULL,
    created_by TEXT,
    created_at INTEGER NOT NULL
  );
  `,
  // v12: races (the same prompt on several sessions)
  `
  ALTER TABLE sessions ADD COLUMN race_id TEXT;
  `,
  // v13: reviewer sessions, and comments proposed by an agent (the CHECK of `status` has to be rebuilt to accept `proposed`)
  (db) => {
    db.exec("ALTER TABLE sessions ADD COLUMN review_of TEXT");
    db.exec(`
      CREATE TABLE comments_v13 (
        id         TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        path       TEXT NOT NULL,
        side       TEXT NOT NULL CHECK (side IN ('old','new')),
        line       INTEGER NOT NULL,
        line_text  TEXT NOT NULL,
        text       TEXT NOT NULL,
        status     TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('proposed','open','sent','resolved')),
        created_at INTEGER NOT NULL,
        sent_at    INTEGER,
        author     TEXT
      );
      INSERT INTO comments_v13 (id, session_id, path, side, line, line_text, text, status, created_at, sent_at, author)
        SELECT id, session_id, path, side, line, line_text, text, status, created_at, sent_at, author FROM comments;
      DROP TABLE comments;
      ALTER TABLE comments_v13 RENAME TO comments;
      CREATE INDEX comments_by_session ON comments (session_id, created_at);
    `);
  },
  // v14: recipes (named session starting points, per workspace)
  `
  CREATE TABLE recipes (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT,
    agent TEXT,
    model TEXT,
    mode TEXT,
    prompt TEXT,
    task_title TEXT,
    created_by TEXT,
    created_at INTEGER NOT NULL
  );
  `,
  // v15: links between sessions (a Maalem session on at least one end)
  `
  CREATE TABLE session_links (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    from_kind TEXT NOT NULL, from_agent TEXT, from_ref TEXT NOT NULL,
    to_kind TEXT NOT NULL, to_agent TEXT, to_ref TEXT NOT NULL,
    kind TEXT NOT NULL,
    note TEXT,
    created_by TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX session_links_by_workspace ON session_links (workspace_id);
  `,
  // v16: a message between sessions needs no task (task_id becomes optional); every proposal records its workspace
  `
  CREATE TABLE handoffs_v16 (
    id           TEXT PRIMARY KEY,
    task_id      TEXT REFERENCES tasks(id) ON DELETE CASCADE,
    kind         TEXT NOT NULL CHECK (kind IN ('message','contract')),
    from_session TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    to_session   TEXT REFERENCES sessions(id) ON DELETE CASCADE,
    text         TEXT NOT NULL,
    summary      TEXT NOT NULL DEFAULT '',
    base_version INTEGER,
    status       TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
    reason       TEXT,
    created_at   INTEGER NOT NULL,
    decided_at   INTEGER,
    decided_by   TEXT,
    workspace_id TEXT
  );
  INSERT INTO handoffs_v16 (id, task_id, kind, from_session, to_session, text, summary, base_version, status, reason, created_at, decided_at, decided_by, workspace_id)
    SELECT h.id, h.task_id, h.kind, h.from_session, h.to_session, h.text, h.summary, h.base_version, h.status, h.reason, h.created_at, h.decided_at, h.decided_by, t.workspace_id
    FROM handoffs h LEFT JOIN tasks t ON t.id = h.task_id;
  DROP TABLE handoffs;
  ALTER TABLE handoffs_v16 RENAME TO handoffs;
  CREATE INDEX handoffs_by_task ON handoffs (task_id, created_at);
  `,
  // v17: integrity of workspace_id. The four small tables get a real foreign key (rows of a workspace that no longer exists are dropped
  // first); sessions and tasks, too big to rebuild, get triggers: no row for an unknown workspace, no workspace deleted under them.
  `
  DELETE FROM approval_rules WHERE workspace_id NOT IN (SELECT id FROM workspaces);
  CREATE TABLE approval_rules_v17 (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    tool TEXT NOT NULL, scope TEXT NOT NULL, action TEXT NOT NULL, note TEXT, created_by TEXT, created_at INTEGER NOT NULL
  );
  INSERT INTO approval_rules_v17 SELECT id, workspace_id, tool, scope, action, note, created_by, created_at FROM approval_rules;
  DROP TABLE approval_rules;
  ALTER TABLE approval_rules_v17 RENAME TO approval_rules;

  DELETE FROM workspace_checks WHERE workspace_id NOT IN (SELECT id FROM workspaces);
  CREATE TABLE workspace_checks_v17 (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    name TEXT NOT NULL, command TEXT NOT NULL, created_by TEXT, created_at INTEGER NOT NULL
  );
  INSERT INTO workspace_checks_v17 SELECT id, workspace_id, name, command, created_by, created_at FROM workspace_checks;
  DROP TABLE workspace_checks;
  ALTER TABLE workspace_checks_v17 RENAME TO workspace_checks;

  DELETE FROM recipes WHERE workspace_id NOT IN (SELECT id FROM workspaces);
  CREATE TABLE recipes_v17 (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    name TEXT NOT NULL, description TEXT, agent TEXT, model TEXT, mode TEXT, prompt TEXT, task_title TEXT, created_by TEXT, created_at INTEGER NOT NULL
  );
  INSERT INTO recipes_v17 SELECT id, workspace_id, name, description, agent, model, mode, prompt, task_title, created_by, created_at FROM recipes;
  DROP TABLE recipes;
  ALTER TABLE recipes_v17 RENAME TO recipes;

  DELETE FROM session_links WHERE workspace_id NOT IN (SELECT id FROM workspaces);
  CREATE TABLE session_links_v17 (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    from_kind TEXT NOT NULL, from_agent TEXT, from_ref TEXT NOT NULL,
    to_kind TEXT NOT NULL, to_agent TEXT, to_ref TEXT NOT NULL,
    kind TEXT NOT NULL, note TEXT, created_by TEXT, created_at INTEGER NOT NULL
  );
  INSERT INTO session_links_v17 SELECT id, workspace_id, from_kind, from_agent, from_ref, to_kind, to_agent, to_ref, kind, note, created_by, created_at FROM session_links;
  DROP TABLE session_links;
  ALTER TABLE session_links_v17 RENAME TO session_links;
  CREATE INDEX session_links_by_workspace ON session_links (workspace_id);

  CREATE TRIGGER sessions_workspace_insert BEFORE INSERT ON sessions
    WHEN NEW.workspace_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM workspaces WHERE id = NEW.workspace_id)
    BEGIN SELECT RAISE(ABORT, 'unknown workspace'); END;
  CREATE TRIGGER tasks_workspace_insert BEFORE INSERT ON tasks
    WHEN NEW.workspace_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM workspaces WHERE id = NEW.workspace_id)
    BEGIN SELECT RAISE(ABORT, 'unknown workspace'); END;
  CREATE TRIGGER workspaces_in_use BEFORE DELETE ON workspaces
    WHEN EXISTS (SELECT 1 FROM sessions WHERE workspace_id = OLD.id) OR EXISTS (SELECT 1 FROM tasks WHERE workspace_id = OLD.id)
    BEGIN SELECT RAISE(ABORT, 'workspace still has sessions or tasks'); END;
  `,
];

export const hashToken = (t: string) => createHash("sha256").update(t).digest("hex");

/** Safe directory-name form of a repo folder name (it becomes a path segment). */
export function repoNameFromPath(p: string): string {
  const base = path.basename(p).replace(/[^A-Za-z0-9._-]/g, "-").replace(/^[.-]+/, "");
  return base || "repo";
}

export function defaultDataDir(): string {
  return process.env.MAALEM_DATA ?? path.join(os.homedir(), ".maalem");
}

/**
 * Thin repository over SQLite. Everything the daemon needs to survive a restart lives here;
 * the rest of the code never writes SQL, so the engine can be swapped (e.g. Postgres) later.
 */
export class Store {
  private db: Database;

  constructor(readonly dataDir = defaultDataDir()) {
    mkdirSync(dataDir, { recursive: true });
    this.db = new Database(path.join(dataDir, "maalem.db"), { create: true });
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON;");
    this.migrate();
  }

  private migrate(): void {
    const current = (this.db.query("PRAGMA user_version").get() as { user_version: number }).user_version;
    // An older app opening data written by a newer one (after a downgrade) could silently corrupt it: refuse.
    if (current > MIGRATIONS.length) throw new Error(`the data in ${this.dataDir} was written by a newer Maalem (schema ${current}, this version knows ${MIGRATIONS.length}): update Maalem, or use another data folder`);
    // Before changing the schema of existing data, keep a copy of it (one per source version, never overwritten).
    if (current > 0 && current < MIGRATIONS.length) {
      const backup = path.join(this.dataDir, `maalem.db.before-v${current}`);
      if (!existsSync(backup)) this.db.exec(`VACUUM INTO '${backup.replace(/'/g, "''")}'`);
    }
    for (let v = current; v < MIGRATIONS.length; v++) {
      this.db.transaction(() => {
        const m = MIGRATIONS[v]!;
        if (typeof m === "string") this.db.exec(m);
        else m(this.db);
        this.db.exec(`PRAGMA user_version = ${v + 1}`);
      })();
    }
  }

  /** Runs `fn` as one transaction: everything it writes lands, or nothing does. */
  transaction<T>(fn: () => T): T {
    return this.db.transaction(fn)();
  }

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
  settingsOf(scope: string, owner: string): Record<string, boolean | number | string> {
    const rows = this.db.query("SELECT key, value FROM settings WHERE scope = ? AND owner = ?").all(scope, owner) as { key: string; value: string }[];
    return Object.fromEntries(rows.map((r) => [r.key, JSON.parse(r.value)]));
  }

  /** Every workspace's settings, by workspace id. */
  allWorkspaceSettings(): Record<string, Record<string, boolean | number | string>> {
    const rows = this.db.query("SELECT owner, key, value FROM settings WHERE scope = 'workspace'").all() as { owner: string; key: string; value: string }[];
    const out: Record<string, Record<string, boolean | number | string>> = {};
    for (const r of rows) (out[r.owner] ??= {})[r.key] = JSON.parse(r.value);
    return out;
  }

  /** `value: null` removes the setting (back to the next scope's). */
  setSetting(scope: string, owner: string, key: string, value: boolean | number | string | null): void {
    if (value === null) this.db.query("DELETE FROM settings WHERE scope = ? AND owner = ? AND key = ?").run(scope, owner, key);
    else this.db.query("INSERT INTO settings (scope, owner, key, value) VALUES (?, ?, ?, ?) ON CONFLICT (scope, owner, key) DO UPDATE SET value = excluded.value").run(scope, owner, key, JSON.stringify(value));
  }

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
  deleteRule(id: string): void {
    this.db.query("DELETE FROM approval_rules WHERE id = ?").run(id);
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
  setSessionWorkspace(id: string, workspaceId: string): void {
    this.db.query("UPDATE sessions SET workspace_id = $w WHERE id = $id").run({ $w: workspaceId, $id: id });
  }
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

  // ---- mounts (one worktree per repo per session)
  insertMount(sessionId: string, m: MountRow): void {
    this.db
      .query("INSERT INTO mounts (session_id, name, repo_id, worktree_dir, branch, base) VALUES ($sessionId, $name, $repo_id, $worktree_dir, $branch, $base)")
      .run(toParams({ sessionId, ...m }));
  }
  listMounts(sessionId: string): MountRow[] {
    return this.db.query("SELECT name, repo_id, worktree_dir, branch, base FROM mounts WHERE session_id = $s ORDER BY name").all({ $s: sessionId }) as MountRow[];
  }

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
    return this.listHandoffs().find((h) => h.id === id);
  }
  /** Pending ones, plus the most recent decided ones (the UI shows a short history). */
  listHandoffs(): HandoffInfo[] {
    const rows = this.db
      .query(
        `SELECT * FROM handoffs WHERE status = 'pending'
         UNION ALL SELECT * FROM (SELECT * FROM handoffs WHERE status != 'pending' ORDER BY decided_at DESC LIMIT 100)
         ORDER BY created_at`,
      )
      .all() as {
        id: string; task_id: string | null; workspace_id: string | null; kind: "message" | "contract"; from_session: string; to_session: string | null; text: string; summary: string;
        base_version: number | null; status: HandoffStatus; reason: string | null; created_at: number; decided_at: number | null; decided_by: string | null;
      }[];
    return rows.map((r) => ({
      id: r.id, kind: r.kind, from: r.from_session,
      ...(r.task_id ? { taskId: r.task_id } : {}), ...(r.workspace_id ? { workspaceId: r.workspace_id } : {}), text: r.text, summary: r.summary, status: r.status, createdAt: r.created_at,
      ...(r.to_session ? { to: r.to_session } : {}),
      ...(r.base_version != null ? { baseVersion: r.base_version } : {}),
      ...(r.reason ? { reason: r.reason } : {}),
      ...(r.decided_at != null ? { decidedAt: r.decided_at } : {}),
      ...(r.decided_by ? { decidedBy: r.decided_by } : {}),
    }));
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

  deleteSession(id: string): void {
    this.transaction(() => {
      this.db.query("DELETE FROM sessions WHERE id = $id").run({ $id: id }); // events cascade
      this.db.query("DELETE FROM session_links WHERE (from_kind = 'maalem' AND from_ref = ?1) OR (to_kind = 'maalem' AND to_ref = ?1)").run(id);
    });
  }

  listSessions(): SessionRow[] {
    return this.db.query("SELECT * FROM sessions ORDER BY created_at").all() as SessionRow[];
  }

  insertEvent(sessionId: string, e: SessionEvent): void {
    this.db
      .query("INSERT INTO events (session_id, seq, ts, kind, data) VALUES ($s, $seq, $ts, $kind, $data)")
      .run({ $s: sessionId, $seq: e.seq, $ts: e.ts, $kind: e.kind, $data: JSON.stringify(e.data ?? null) });
  }

  loadEvents(sessionId: string): SessionEvent[] {
    const rows = this.db
      .query("SELECT seq, ts, kind, data FROM events WHERE session_id = $s ORDER BY seq")
      .all({ $s: sessionId }) as { seq: number; ts: number; kind: string; data: string }[];
    return rows.map((r) => ({ seq: r.seq, ts: r.ts, kind: r.kind, data: JSON.parse(r.data) }));
  }

  insertComment(c: ReviewComment): void {
    this.db
      .query(
        `INSERT INTO comments (id, session_id, path, side, line, line_text, text, status, created_at, sent_at, author)
         VALUES ($id, $session, $path, $side, $line, $lineText, $text, $status, $createdAt, $sentAt, $author)`,
      )
      .run(toParams({ sentAt: null, author: null, ...c }));
  }

  listComments(sessionId: string): ReviewComment[] {
    const rows = this.db.query("SELECT * FROM comments WHERE session_id = $s ORDER BY created_at, rowid").all({ $s: sessionId }) as {
      id: string; session_id: string; path: string; side: "old" | "new"; line: number; line_text: string; text: string;
      status: CommentStatus; created_at: number; sent_at: number | null; author: string | null;
    }[];
    return rows.map((r) => ({
      id: r.id, session: r.session_id, path: r.path, side: r.side, line: r.line, lineText: r.line_text, text: r.text,
      status: r.status, createdAt: r.created_at, ...(r.sent_at != null ? { sentAt: r.sent_at } : {}), ...(r.author ? { author: r.author } : {}),
    }));
  }

  /** Scoped to the session: an id from another session can never be touched. */
  setCommentStatus(sessionId: string, ids: string[], status: CommentStatus): number {
    let n = 0;
    this.db.transaction(() => {
      for (const id of ids) {
        const sentAt = status === "sent" ? Date.now() : null;
        n += this.db
          .query("UPDATE comments SET status = $status, sent_at = COALESCE($sentAt, sent_at) WHERE id = $id AND session_id = $s")
          .run({ $status: status, $sentAt: sentAt, $id: id, $s: sessionId }).changes;
      }
    })();
    return n;
  }

  deleteComment(sessionId: string, id: string): void {
    this.db.query("DELETE FROM comments WHERE id = $id AND session_id = $s").run({ $id: id, $s: sessionId });
  }

  // ---------- users ----------
  private userRow(r: { id: string; name: string; email: string | null; role: Role; created_at: number; revoked_at: number | null; last_seen: number | null }): UserInfo {
    return { id: r.id, name: r.name, role: r.role, createdAt: r.created_at, revoked: r.revoked_at != null, online: false, ...(r.email ? { email: r.email } : {}), ...(r.last_seen != null ? { lastSeen: r.last_seen } : {}) };
  }
  listUsers(): UserInfo[] {
    return (this.db.query("SELECT * FROM users ORDER BY revoked_at IS NOT NULL, created_at").all() as Parameters<Store["userRow"]>[0][]).map((r) => this.userRow(r));
  }
  getUser(id: string): UserInfo | undefined {
    const r = this.db.query("SELECT * FROM users WHERE id = $id").get({ $id: id }) as Parameters<Store["userRow"]>[0] | null;
    return r ? this.userRow(r) : undefined;
  }
  /** Active user owning this token, if any. */
  userByToken(token: string): UserInfo | undefined {
    const r = this.db.query("SELECT * FROM users WHERE token_hash = $h AND revoked_at IS NULL").get({ $h: hashToken(token) }) as Parameters<Store["userRow"]>[0] | null;
    return r ? this.userRow(r) : undefined;
  }
  activeAdmins(): number {
    return (this.db.query("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND revoked_at IS NULL").get() as { n: number }).n;
  }
  activeUsers(): number {
    return (this.db.query("SELECT COUNT(*) AS n FROM users WHERE revoked_at IS NULL").get() as { n: number }).n;
  }
  insertUser(u: { id: string; name: string; email?: string; role: Role; token: string }): void {
    this.db
      .query("INSERT INTO users (id, name, email, role, token_hash, created_at) VALUES ($id, $name, $email, $role, $h, $at)")
      .run({ $id: u.id, $name: u.name, $email: u.email ?? null, $role: u.role, $h: hashToken(u.token), $at: Date.now() });
  }
  updateUser(id: string, patch: { name?: string; email?: string | null; role?: Role }): void {
    const sets: string[] = [];
    const p: Record<string, string | number | null> = { $id: id };
    if (patch.name !== undefined) (sets.push("name = $name"), (p.$name = patch.name));
    if (patch.email !== undefined) (sets.push("email = $email"), (p.$email = patch.email));
    if (patch.role !== undefined) (sets.push("role = $role"), (p.$role = patch.role));
    if (sets.length) this.db.query(`UPDATE users SET ${sets.join(", ")} WHERE id = $id AND revoked_at IS NULL`).run(p);
  }
  setUserToken(id: string, token: string): void {
    this.db.query("UPDATE users SET token_hash = $h WHERE id = $id AND revoked_at IS NULL").run({ $h: hashToken(token), $id: id });
  }
  /** Revoked users stay in the table (their name stays on what they did) but can never log in again. */
  revokeUser(id: string): void {
    this.db.query("UPDATE users SET revoked_at = $at, token_hash = $h WHERE id = $id AND revoked_at IS NULL").run({ $at: Date.now(), $h: `revoked:${id}`, $id: id });
  }
  touchUser(id: string): void {
    this.db.query("UPDATE users SET last_seen = $at WHERE id = $id").run({ $at: Date.now(), $id: id });
  }

  close(): void {
    this.db.close();
  }
}

/** bun:sqlite wants named parameters prefixed with `$`. */
function toParams(o: object): Record<string, string | number | null> {
  return Object.fromEntries(Object.entries(o).map(([k, v]) => [`$${k}`, v ?? null]));
}
