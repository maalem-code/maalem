import { randomUUID } from "node:crypto";
import { can } from "../auth.js";
import { listCheckout, listDirs, readConfined } from "../browse.js";
import { checkAgent } from "../agentcheck.js";
import { cloneRepo } from "../clone.js";
import { searchCheckout } from "../search.js";
import type { Handlers } from "./types.js";

/** Repositories and workspaces: registering, naming, composing. Mostly admin-only. */
export const workspaceHandlers: Handlers<"dir_list" | "agent_check" | "repo_clone" | "repo_files" | "repo_search" | "repo_file" | "repo_add" | "repo_remove" | "workspace_create" | "workspace_rename" | "workspace_delete" | "workspace_add_repo" | "workspace_remove_repo" | "rule_add" | "rule_delete" | "check_add" | "check_delete" | "recipe_add" | "recipe_delete"> = {
  async dir_list(m, { me, reply }) {
    if (!can.manageRepos(me)) throw new Error("only an admin can browse folders to register repositories");
    reply({ t: "dir_list", ...(await listDirs(m.path)) });
  },
  async agent_check(m, { app, me, reply }) {
    if (!can.manageRepos(me)) throw new Error("only an admin can test an agent");
    const provider = app.extHost.provider(m.agent);
    if (!provider) throw new Error(`unknown agent: ${m.agent}`);
    reply({ t: "agent_check_result", id: m.id, agent: m.agent, ...(await checkAgent(provider, { withReply: m.withReply })) });
  },
  async repo_clone(m, { app, me, reply }) {
    if (!can.manageRepos(me)) throw new Error("only an admin can clone repositories");
    if (m.workspaceId) app.workspaceById(m.workspaceId);
    try {
      const repo = await app.registerRepo(await cloneRepo(app.store.dataDir, m.url));
      if (m.workspaceId) app.store.workspaces.addWorkspaceRepo(m.workspaceId, repo.id);
      app.pushWorkspaces();
      reply({ t: "clone_result", url: m.url, repoId: repo.id });
    } catch (e) {
      reply({ t: "clone_result", url: m.url, error: e instanceof Error ? e.message : String(e) });
    }
  },
  async repo_files(m, { app, reply }) {
    const r = app.repoById(m.repo);
    reply({ t: "repo_files", repo: r.id, ...(await listCheckout(r.path)) });
  },
  async repo_search(m, { app, reply }) {
    const r = app.repoById(m.repo);
    reply({ t: "search_result", id: m.id, ...(await searchCheckout(r.path, m)) });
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
      app.store.workspaces.deleteRepo(m.id);
    } catch {
      throw new Error("this repository is used by a session: remove the session first");
    }
    app.pushRepos();
    app.pushTasks();
  },
  workspace_create(m, { app, me }) {
    if (!can.manageRepos(me)) throw new Error("only an admin can create workspaces");
    if (app.store.workspaces.listWorkspaces().some((w) => w.name === m.name)) throw new Error(`a workspace named "${m.name}" already exists`);
    app.store.workspaces.insertWorkspace({ id: randomUUID().slice(0, 8), name: m.name, createdAt: Date.now() });
    app.pushWorkspaces();
  },
  workspace_rename(m, { app, me }) {
    if (!can.manageRepos(me)) throw new Error("only an admin can rename workspaces");
    app.workspaceById(m.id);
    if (app.store.workspaces.listWorkspaces().some((w) => w.name === m.name && w.id !== m.id)) throw new Error(`a workspace named "${m.name}" already exists`);
    app.store.workspaces.renameWorkspace(m.id, m.name);
    app.pushWorkspaces();
  },
  rule_add(m, { app, me }) {
    if (!can.manageRepos(me)) throw new Error("only an admin can set approval rules");
    app.workspaceById(m.workspaceId);
    const mine = app.store.governance.listRules().filter((r) => r.workspaceId === m.workspaceId);
    if (mine.length >= 50) throw new Error("too many rules in this workspace (50)");
    if (mine.some((r) => r.tool === m.tool && r.scope === m.scope && r.action === m.action)) throw new Error("this rule already exists");
    app.store.governance.addRule({ id: randomUUID().slice(0, 8), workspaceId: m.workspaceId, tool: m.tool, scope: m.scope, action: m.action, ...(m.note ? { note: m.note } : {}), createdBy: me.id, createdAt: Date.now() });
    app.pushRules();
  },
  recipe_add(m, { app, me }) {
    if (!can.manageRepos(me)) throw new Error("only an admin can write recipes");
    app.workspaceById(m.workspaceId);
    const mine = app.store.governance.listRecipes().filter((r) => r.workspaceId === m.workspaceId);
    if (mine.length >= 30) throw new Error("too many recipes in this workspace (30)");
    if (mine.some((r) => r.name.toLowerCase() === m.name.toLowerCase())) throw new Error("a recipe with this name already exists");
    if (m.agent && !app.extHost.provider(m.agent)) throw new Error(`unknown agent "${m.agent}" (is its extension enabled?)`);
    if (!m.prompt?.trim() && !m.taskTitle?.trim() && !m.agent && !m.model && !m.mode) throw new Error("an empty recipe does nothing: set an agent, a model, a mode, a prompt or a task");
    app.store.governance.addRecipe({
      id: randomUUID().slice(0, 8), workspaceId: m.workspaceId, name: m.name, createdBy: me.id, createdAt: Date.now(),
      ...(m.description ? { description: m.description } : {}), ...(m.agent ? { agent: m.agent } : {}), ...(m.model ? { model: m.model } : {}),
      ...(m.mode ? { mode: m.mode } : {}), ...(m.prompt?.trim() ? { prompt: m.prompt } : {}), ...(m.taskTitle ? { taskTitle: m.taskTitle } : {}),
    });
    app.pushRecipes();
  },
  recipe_delete(m, { app, me }) {
    if (!can.manageRepos(me)) throw new Error("only an admin can write recipes");
    if (!app.store.governance.listRecipes().some((r) => r.id === m.id)) throw new Error("unknown recipe");
    app.store.governance.deleteRecipe(m.id);
    app.pushRecipes();
  },
  rule_delete(m, { app, me }) {
    if (!can.manageRepos(me)) throw new Error("only an admin can set approval rules");
    if (!app.store.governance.listRules().some((r) => r.id === m.id)) throw new Error("unknown rule");
    app.store.governance.deleteRule(m.id);
    app.pushRules();
  },
  check_add(m, { app, me }) {
    if (!can.manageRepos(me)) throw new Error("only an admin can define checks (they run commands on this machine)");
    app.workspaceById(m.workspaceId);
    const mine = app.store.governance.listChecks().filter((c) => c.workspaceId === m.workspaceId);
    if (mine.length >= 20) throw new Error("too many checks in this workspace (20)");
    if (mine.some((c) => c.name === m.name)) throw new Error(`a check named "${m.name}" already exists`);
    app.store.governance.addCheck({ id: randomUUID().slice(0, 8), workspaceId: m.workspaceId, name: m.name, command: m.command, createdBy: me.id, createdAt: Date.now() });
    app.pushChecks();
  },
  check_delete(m, { app, me }) {
    if (!can.manageRepos(me)) throw new Error("only an admin can define checks");
    if (!app.store.governance.listChecks().some((c) => c.id === m.id)) throw new Error("unknown check");
    app.store.governance.deleteCheck(m.id);
    app.pushChecks();
  },
  workspace_delete(m, { app, me }) {
    if (!can.manageRepos(me)) throw new Error("only an admin can delete workspaces");
    app.workspaceById(m.id);
    if ([...app.sessions.values()].some((x) => x.workspaceId === m.id) || app.store.tasks.listTasks().some((t) => t.workspaceId === m.id))
      throw new Error("this workspace still has sessions or tasks: remove them first");
    app.store.workspaces.deleteWorkspace(m.id);
    app.pushWorkspaces();
  },
  async workspace_add_repo(m, { app, me }) {
    if (!can.manageRepos(me)) throw new Error("only an admin can change a workspace's repositories");
    app.workspaceById(m.id);
    const repo = m.path ? await app.registerRepo(m.path) : app.store.workspaces.listRepos().find((r) => r.id === m.repoId);
    if (!repo) throw new Error("give a repository id or a folder path");
    app.store.workspaces.addWorkspaceRepo(m.id, repo.id);
    app.pushWorkspaces();
  },
  workspace_remove_repo(m, { app, me }) {
    if (!can.manageRepos(me)) throw new Error("only an admin can change a workspace's repositories");
    app.workspaceById(m.id);
    if ([...app.sessions.values()].some((x) => x.workspaceId === m.id && x.mounts.some((mt) => mt.repoId === m.repoId)))
      throw new Error("a session of this workspace uses this repository: remove the session first");
    app.store.workspaces.removeWorkspaceRepo(m.id, m.repoId);
    app.pushWorkspaces();
  },
};
