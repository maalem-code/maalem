import { notFound } from "@maalem/protocol";
import { randomUUID } from "node:crypto";
import type { RepoInfo, WorkspaceInfo } from "@maalem/protocol";

/** What the workspace rules need from the world: the two registries, and who to tell when a workspace changed. */
export interface WorkspaceDeps {
  listWorkspaces(): WorkspaceInfo[];
  listRepos(): RepoInfo[];
  insertWorkspace(w: { id: string; name: string; createdAt: number }): void;
  addWorkspaceRepo(workspaceId: string, repoId: string): void;
  renameWorkspace(id: string, name: string): void;
  removeWorkspaceRepo(workspaceId: string, repoId: string): void;
  deleteWorkspace(id: string): void;
  /** Sessions and tasks that belong to a workspace (a workspace in use cannot be removed). */
  usage(workspaceId: string): { sessions: { repoIds: string[] }[]; tasks: number };
  changed(): void;
  newId?(): string;
  now?(): number;
}

/** The name given to a workspace made for repositories nobody named a workspace for. */
export const DEFAULT_WORKSPACE_NAME = "Espace par défaut";

/**
 * The workspace rules: names are unique, a workspace in use cannot be deleted or lose a repository a session mounts, and callers that
 * predate workspaces (scripts, `--repo`, old data) get the tightest workspace that holds their repositories, or a new one.
 */
export class WorkspaceService {
  constructor(private readonly d: WorkspaceDeps) {}

  byId(id: string): WorkspaceInfo {
    const w = this.d.listWorkspaces().find((x) => x.id === id);
    if (!w) throw notFound(`unknown workspace ${id}`);
    return w;
  }

  create(name: string): WorkspaceInfo {
    this.assertFree(name);
    const w = { id: this.id(), name, createdAt: this.now() };
    this.d.insertWorkspace(w);
    this.d.changed();
    return this.byId(w.id);
  }

  rename(id: string, name: string): void {
    this.byId(id);
    this.assertFree(name, id);
    this.d.renameWorkspace(id, name);
    this.d.changed();
  }

  delete(id: string): void {
    this.byId(id);
    const u = this.d.usage(id);
    if (u.sessions.length || u.tasks) throw new Error("this workspace still has sessions or tasks: remove them first");
    this.d.deleteWorkspace(id);
    this.d.changed();
  }

  addRepo(id: string, repoId: string): void {
    this.byId(id);
    this.d.addWorkspaceRepo(id, repoId);
    this.d.changed();
  }

  removeRepo(id: string, repoId: string): void {
    this.byId(id);
    if (this.d.usage(id).sessions.some((s) => s.repoIds.includes(repoId))) throw new Error("a session of this workspace uses this repository: remove the session first");
    this.d.removeWorkspaceRepo(id, repoId);
    this.d.changed();
  }

  /**
   * The workspace holding all of these repositories (the tightest one), or a new one named after them. Never changes an existing
   * workspace. `fallbackName` is for an empty list.
   */
  forRepos(repoIds: string[], fallbackName: string = DEFAULT_WORKSPACE_NAME): string {
    const all = this.d.listWorkspaces();
    const fits = all.filter((w) => repoIds.every((id) => w.repoIds.includes(id))).sort((a, b) => a.repoIds.length - b.repoIds.length);
    if (fits[0]) return fits[0].id;
    const repos = this.d.listRepos();
    const base = repoIds.map((id) => repos.find((r) => r.id === id)?.name).filter(Boolean).join(" + ") || fallbackName;
    let name = base;
    for (let i = 2; all.some((w) => w.name === name); i++) name = `${base} (${i})`;
    const id = this.id();
    this.d.insertWorkspace({ id, name, createdAt: this.now() });
    for (const r of repoIds) this.d.addWorkspaceRepo(id, r);
    this.d.changed();
    return id;
  }

  private assertFree(name: string, except?: string): void {
    if (this.d.listWorkspaces().some((w) => w.name === name && w.id !== except)) throw new Error(`a workspace named "${name}" already exists`);
  }
  private id = () => (this.d.newId ?? (() => randomUUID().slice(0, 8)))();
  private now = () => (this.d.now ?? Date.now)();
}
