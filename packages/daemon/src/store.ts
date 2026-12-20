import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { CommentRepo } from "./store/comments.js";
import { CoordinationRepo } from "./store/coordination.js";
import { EventRepo } from "./store/events.js";
import { GovernanceRepo } from "./store/governance.js";
import { migrate } from "./store/migrations.js";
import { SessionRepo } from "./store/sessions.js";
import { SettingsRepo } from "./store/settings.js";
import { TaskRepo } from "./store/tasks.js";
import { UserRepo } from "./store/users.js";
import { WorkspaceRepo } from "./store/workspaces.js";

export { hashToken } from "./hash.js";
export { MIGRATIONS } from "./store/migrations.js";
export { repoNameFromPath } from "./store/shared.js";
export type { MountRow, SessionRow, SessionRowPatch } from "./store/shared.js";

export function defaultDataDir(): string {
  return process.env.MAALEM_DATA ?? path.join(os.homedir(), ".maalem");
}

/**
 * SQLite, split by aggregate: each repository owns the tables of one part of the domain and nothing else writes SQL, so the
 * engine can be swapped later. The store opens the database, migrates it, hands out the repositories and offers transactions
 * that span several of them.
 */
export class Store {
  private db: Database;
  readonly sessions: SessionRepo;
  readonly events: EventRepo;
  readonly comments: CommentRepo;
  readonly workspaces: WorkspaceRepo;
  readonly settings: SettingsRepo;
  readonly governance: GovernanceRepo;
  readonly tasks: TaskRepo;
  readonly coordination: CoordinationRepo;
  readonly users: UserRepo;

  constructor(readonly dataDir = defaultDataDir()) {
    mkdirSync(dataDir, { recursive: true });
    this.db = new Database(path.join(dataDir, "maalem.db"), { create: true });
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON;");
    migrate(this.db, dataDir);
    this.sessions = new SessionRepo(this.db);
    this.events = new EventRepo(this.db);
    this.comments = new CommentRepo(this.db);
    this.workspaces = new WorkspaceRepo(this.db);
    this.settings = new SettingsRepo(this.db);
    this.governance = new GovernanceRepo(this.db);
    this.tasks = new TaskRepo(this.db);
    this.coordination = new CoordinationRepo(this.db);
    this.users = new UserRepo(this.db);
  }

  /** Runs `fn` as one transaction across repositories: everything it writes lands, or nothing does. */
  transaction<T>(fn: () => T): T {
    return this.db.transaction(fn)();
  }

  close(): void {
    this.db.close();
  }
}
