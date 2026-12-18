import type { RepoInfo, UserInfo } from "@maalem/protocol";
import { can } from "../auth.js";
import { DEFAULT_AGENT } from "../builtin.js";
import { Session } from "../session.js";
import type { Handlers } from "./types.js";

/** Only whoever queued a prompt, or an admin, may take it back or reorder it. */
function ownQueued(s: Session, id: string, me: UserInfo): void {
  const q = s.queued.find((x) => x.id === id);
  if (!q) throw new Error("this prompt is no longer queued");
  if (me.role !== "admin" && q.by !== me.id) throw new Error("seul l'auteur du message ou un admin peut le retirer ou le déplacer");
}

/** Starting, driving and closing sessions, and reading what they produced. */
export const sessionHandlers: Handlers<"hello" | "create" | "prompt" | "prompt_cancel" | "prompt_move" | "check_run" | "permission" | "cancel" | "resume" | "diff" | "files" | "file" | "session_config" | "quota_status" | "session_task" | "close"> = {
  hello(m, { app, ws }) {
    // On (re)connect and on every workspace switch: scope the page and replay what it has not seen yet.
    app.syncPage(ws, m.workspaceId, m.cursors);
  },
  async create(m, { app, me, fail }) {
    const { store, workspaceById, registerRepo } = app;
    const task = m.taskId ? store.listTasks().find((t) => t.id === m.taskId) : undefined;
    if (m.taskId && !task) throw new Error(`unknown task ${m.taskId}`);
    const all = store.listRepos();
    const wsp = m.workspaceId ?? task?.workspaceId;
    const workspace = wsp ? workspaceById(wsp) : undefined;
    if (task?.workspaceId && workspace && task.workspaceId !== workspace.id) throw new Error("the task belongs to another workspace");
    const byId = (id: string) => all.find((r) => r.id === id) ?? (() => { throw new Error(`unknown repository ${id}`); })();
    let repos: RepoInfo[];
    if (m.repoIds?.length) {
      repos = m.repoIds.map(byId);
    } else if (m.repo) {
      repos = [await registerRepo(m.repo)];
    } else if (task?.repoIds.length) {
      repos = task.repoIds.map((id) => all.find((r) => r.id === id)).filter((r): r is RepoInfo => !!r);
    } else if (workspace?.repoIds.length) {
      repos = workspace.repoIds.map(byId);
    } else if (app.defaultRepo) {
      repos = [await registerRepo(app.defaultRepo)];
    } else {
      throw new Error(workspace ? "this workspace has no repository yet: add one first" : "choose a workspace and at least one repository");
    }
    if (new Set(repos.map((r) => r.id)).size !== repos.length) throw new Error("a repository can only be mounted once per session");
    if (workspace && repos.some((r) => !workspace.repoIds.includes(r.id))) throw new Error("a repository of the session is not in the workspace");
    const agent = m.agent ?? DEFAULT_AGENT;
    const provider = app.extHost.provider(agent);
    if (!provider) throw new Error(`unknown agent "${agent}" (is its extension enabled?)`);
    const av = await provider.availability?.();
    if (av && !av.ok) throw new Error(`${provider.label} is not available: ${av.reason}`);
    const sess = await Session.create(repos, store, task?.id, me.id, workspace?.id ?? app.workspaceFor(repos.map((r) => r.id)), agent);
    app.track(sess);
    app.broadcast({ t: "sessions", list: app.listSessions() });
    for (const ev of sess.events) app.broadcast({ t: "event", session: sess.id, ev, replay: true });
    if (m.prompt && sess.state === "idle") sess.prompt(m.prompt, undefined, me.id).catch(fail);
  },
  prompt(m, { s, me, fail }) {
    s.submit(m.text, me.id).catch(fail);
  },
  check_run(m, { app, s, me, fail }) {
    if (!s.workspaceId) throw new Error("this session has no workspace, so it has no checks");
    const defs = app.store.listChecks().filter((c) => c.workspaceId === s.workspaceId && (!m.checkId || c.id === m.checkId));
    if (!defs.length) throw new Error(m.checkId ? "unknown check" : "this workspace defines no checks yet");
    s.runChecks(defs, me.id).catch(fail);
  },
  prompt_cancel(m, { s, me }) {
    ownQueued(s, m.id, me);
    s.cancelQueued(m.id, me.id);
  },
  prompt_move(m, { s, me }) {
    ownQueued(s, m.id, me);
    s.moveQueued(m.id, m.to);
  },
  permission(m, { s, me }) {
    s.resolvePermission(m.id, m.optionId ?? null, me.id);
  },
  async cancel(_m, { s }) {
    await s.cancel();
  },
  resume(_m, { s, fail }) {
    s.resume().catch(fail);
  },
  async diff(_m, { s, reply }) {
    reply({ t: "diff", session: s.id, parts: await s.diff() });
  },
  async files(_m, { s, reply }) {
    reply({ t: "files", session: s.id, ...(await s.listFiles()) });
  },
  async file(m, { s, reply }) {
    reply({ t: "file", session: s.id, path: m.path, ...(await s.readWorktreeFile(m.path)) });
  },
  async session_config(m, { app, me, s }) {
    // Maalem is about control: only an admin may switch the agent to a mode that stops asking or decides for itself.
    if (m.configId === "mode" && (m.value === "bypassPermissions" || m.value === "auto") && !can.manageRepos(me))
      throw new Error("only an admin can let the agent act without asking");
    await s.setConfigOption(m.configId, m.value);
    app.broadcast({ t: "sessions", list: app.listSessions() });
  },
  async quota_status(_m, { s, reply }) {
    reply({ t: "quota", pools: await s.quotaStatus() });
  },
  session_task(m, { app, s }) {
    if (m.taskId && !app.store.listTasks().some((t) => t.id === m.taskId)) throw new Error(`unknown task ${m.taskId}`);
    s.setTask(m.taskId ?? undefined);
    app.broadcast({ t: "sessions", list: app.listSessions() });
    if (m.taskId) void app.pushDelivery(m.taskId);
  },
  async close(m, { app, me, s }) {
    if (m.remove && !can.removeSession(me, s.createdBy)) throw new Error("only the person who started a session (or an admin) can remove it");
    await s.close(Boolean(m.remove));
    if (m.remove) {
      app.sessions.delete(s.id);
      app.coordinator.forget(s.id);
      app.pushHandoffs();
    }
    app.broadcast({ t: "sessions", list: app.listSessions() });
  },
};
