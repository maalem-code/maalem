import { randomUUID } from "node:crypto";
import { can } from "../auth.js";
import { listCheckout, listDirs, readConfined } from "../browse.js";
import type { Handlers } from "./types.js";

/** Repositories and workspaces: registering, naming, composing. Mostly admin-only. */
export const workspaceHandlers: Handlers<"dir_list" | "repo_files" | "repo_file" | "repo_add" | "repo_remove" | "workspace_create" | "workspace_rename" | "workspace_delete" | "workspace_add_repo" | "workspace_remove_repo" | "rule_add" | "rule_delete" | "check_add" | "check_delete"> = {
  async dir_list(m, { me, reply }) {
    if (!can.manageRepos(me)) throw new Error("only an admin can browse folders to register repositories");
    reply({ t: "dir_list", ...(await listDirs(m.path)) });
  },
  async repo_files(m, { app, reply }) {
    const r = app.repoById(m.repo);
    reply({ t: "repo_files", repo: r.id, ...(await listCheckout(r.path)) });
  },
  async repo_file(m, { app, reply }) {
    const r = app.repoById(m.repo);
    reply({ t: "repo_file", repo: r.id, path: m.path, ...(await readConfined(r.path, m.path)) });
  },
  async repo_add(m, { app, me }) {
    if (!can.manageRepos(me)) throw new Error("only an admin can register repositories");
    await app.registerRepo(m.path);
    app.pushRepos();
  },
  repo_remove(m, { app, me }) {
    if (!can.manageRepos(me)) throw new Error("only an admin can remove repositories");
    try {
      app.store.deleteRepo(m.id);
    } catch {
      throw new Error("this repository is used by a session: remove the session first");
    }
    app.pushRepos();
    app.pushTasks();
  },
  workspace_create(m, { app, me }) {
    if (!can.manageRepos(me)) throw new Error("only an admin can create workspaces");
    if (app.store.listWorkspaces().some((w) => w.name === m.name)) throw new Error(`a workspace named "${m.name}" already exists`);
    app.store.insertWorkspace({ id: randomUUID().slice(0, 8), name: m.name, createdAt: Date.now() });
    app.pushWorkspaces();
  },
  workspace_rename(m, { app, me }) {
    if (!can.manageRepos(me)) throw new Error("only an admin can rename workspaces");
    app.workspaceById(m.id);
    if (app.store.listWorkspaces().some((w) => w.name === m.name && w.id !== m.id)) throw new Error(`a workspace named "${m.name}" already exists`);
    app.store.renameWorkspace(m.id, m.name);
    app.pushWorkspaces();
  },
  rule_add(m, { app, me }) {
    if (!can.manageRepos(me)) throw new Error("only an admin can set approval rules");
    app.workspaceById(m.workspaceId);
    const mine = app.store.listRules().filter((r) => r.workspaceId === m.workspaceId);
    if (mine.length >= 50) throw new Error("too many rules in this workspace (50)");
    if (mine.some((r) => r.tool === m.tool && r.scope === m.scope && r.action === m.action)) throw new Error("this rule already exists");
    app.store.addRule({ id: randomUUID().slice(0, 8), workspaceId: m.workspaceId, tool: m.tool, scope: m.scope, action: m.action, ...(m.note ? { note: m.note } : {}), createdBy: me.id, createdAt: Date.now() });
    app.pushRules();
  },
  rule_delete(m, { app, me }) {
    if (!can.manageRepos(me)) throw new Error("only an admin can set approval rules");
    if (!app.store.listRules().some((r) => r.id === m.id)) throw new Error("unknown rule");
    app.store.deleteRule(m.id);
    app.pushRules();
  },
  check_add(m, { app, me }) {
    if (!can.manageRepos(me)) throw new Error("only an admin can define checks (they run commands on this machine)");
    app.workspaceById(m.workspaceId);
    const mine = app.store.listChecks().filter((c) => c.workspaceId === m.workspaceId);
    if (mine.length >= 20) throw new Error("too many checks in this workspace (20)");
    if (mine.some((c) => c.name === m.name)) throw new Error(`a check named "${m.name}" already exists`);
    app.store.addCheck({ id: randomUUID().slice(0, 8), workspaceId: m.workspaceId, name: m.name, command: m.command, createdBy: me.id, createdAt: Date.now() });
    app.pushChecks();
  },
  check_delete(m, { app, me }) {
    if (!can.manageRepos(me)) throw new Error("only an admin can define checks");
    if (!app.store.listChecks().some((c) => c.id === m.id)) throw new Error("unknown check");
    app.store.deleteCheck(m.id);
    app.pushChecks();
  },
  workspace_delete(m, { app, me }) {
    if (!can.manageRepos(me)) throw new Error("only an admin can delete workspaces");
    app.workspaceById(m.id);
    if ([...app.sessions.values()].some((x) => x.workspaceId === m.id) || app.store.listTasks().some((t) => t.workspaceId === m.id))
      throw new Error("this workspace still has sessions or tasks: remove them first");
    app.store.deleteWorkspace(m.id);
    app.pushWorkspaces();
  },
  async workspace_add_repo(m, { app, me }) {
    if (!can.manageRepos(me)) throw new Error("only an admin can change a workspace's repositories");
    app.workspaceById(m.id);
    const repo = m.path ? await app.registerRepo(m.path) : app.store.listRepos().find((r) => r.id === m.repoId);
    if (!repo) throw new Error("give a repository id or a folder path");
    app.store.addWorkspaceRepo(m.id, repo.id);
    app.pushWorkspaces();
  },
  workspace_remove_repo(m, { app, me }) {
    if (!can.manageRepos(me)) throw new Error("only an admin can change a workspace's repositories");
    app.workspaceById(m.id);
    if ([...app.sessions.values()].some((x) => x.workspaceId === m.id && x.mounts.some((mt) => mt.repoId === m.repoId)))
      throw new Error("a session of this workspace uses this repository: remove the session first");
    app.store.removeWorkspaceRepo(m.id, m.repoId);
    app.pushWorkspaces();
  },
};
