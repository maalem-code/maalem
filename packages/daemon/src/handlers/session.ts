import { PROTOCOL_VERSION, type UserInfo } from "@maalem/protocol";
import { can } from "../auth.js";
import { Session } from "../session.js";
import { kickOff, planStart, startSessions } from "../start-sessions.js";
import type { Handlers } from "./types.js";

/** Only whoever queued a prompt, or an admin, may take it back or reorder it. */
function ownQueued(s: Session, id: string, me: UserInfo): void {
  const q = s.queued.find((x) => x.id === id);
  if (!q) throw new Error("this prompt is no longer queued");
  if (me.role !== "admin" && q.by !== me.id) throw new Error("seul l'auteur du message ou un admin peut le retirer ou le déplacer");
}

/** Starting, driving and closing sessions, and reading what they produced. */
export const sessionHandlers: Handlers<"hello" | "create" | "race_keep" | "prompt" | "prompt_cancel" | "prompt_move" | "check_run" | "permission" | "cancel" | "resume" | "diff" | "files" | "search" | "file" | "session_config" | "ping" | "quota_status" | "session_task" | "session_rename" | "close"> = {
  hello(m, { app, ws, reply }) {
    // a page built for another protocol must not be served: it would misread what it gets (no version = a script, accepted)
    if (m.protocol !== undefined && m.protocol !== PROTOCOL_VERSION) {
      app.scopes.set(ws, ""); // such a page gets no workspace data at all
      return reply({ t: "incompatible", server: PROTOCOL_VERSION, client: m.protocol });
    }
    // On (re)connect and on every workspace switch: scope the page and replay what it has not seen yet.
    app.syncPage(ws, m.workspaceId, m.cursors);
  },
  async create(m, { app, me, fail }) {
    const { store } = app;
    const plan = await planStart(m, me, {
      tasks: () => store.tasks.listTasks(), repos: () => store.workspaces.listRepos(), recipes: () => store.governance.listRecipes(),
      workspaceById: app.workspaceById, registerRepo: app.registerRepo, defaultRepo: app.defaultRepo, provider: (id) => app.extHost.provider(id),
    });
    const { started } = await startSessions(plan, {
      workspaceFor: (ids) => app.workspaceFor(ids),
      insertTask: (t) => {
        store.tasks.insertTask({ ...t, description: "", status: "open", createdAt: Date.now() });
        app.pushTasks();
      },
      deleteTask: (id) => {
        store.tasks.deleteTask(id);
        app.pushTasks();
      },
      create: (o) => Session.create(o.repos, store, app.sessionServices, o.taskId, me.id, o.workspaceId, o.agent, o.raceId, undefined, o.adopt),
      track: (s) => app.track(s),
      forget: (s) => app.sessions.delete(s.id),
    }).catch((err) => {
      app.broadcast({ t: "sessions", list: app.listSessions() });
      throw err;
    });
    app.broadcast({ t: "sessions", list: app.listSessions() });
    for (const sess of started) app.broadcast({ t: "events", session: sess.id, list: [...sess.events], replay: true });
    kickOff(started, plan, me.id, fail);
  },
  async race_keep(_m, { app, me, s }) {
    if (!s.raceId) throw new Error("this session is not part of a race");
    const others = [...app.sessions.values()].filter((x) => x.raceId === s.raceId && x.id !== s.id);
    for (const o of others) if (!can.removeSession(me, o.createdBy)) throw new Error("only the person who started a session (or an admin) can remove it");
    s.note("race_kept", { by: me.id, discarded: others.map((o) => ({ id: o.id, agent: o.agentId, title: o.title })) });
    s.endRace();
    for (const o of others) {
      await o.close(true);
      app.sessions.delete(o.id);
      app.coordinator.forget(o.id);
    }
    app.pushHandoffs();
    app.broadcast({ t: "sessions", list: app.listSessions() });
  },
  prompt(m, { s, me, fail }) {
    s.submit(m.text, me.id).catch(fail);
  },
  check_run(m, { app, s, me, fail }) {
    if (!s.workspaceId) throw new Error("this session has no workspace, so it has no checks");
    const defs = app.store.governance.listChecks().filter((c) => c.workspaceId === s.workspaceId && (!m.checkId || c.id === m.checkId));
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
  async search(m, { s, reply }) {
    reply({ t: "search_result", id: m.id, ...(await s.searchFiles(m)) });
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
  ping(_m, { reply }) {
    reply({ t: "pong" });
  },
  session_rename(m, { app, me, s }) {
    if (!can.removeSession(me, s.createdBy)) throw new Error("only the person who started a session (or an admin) can rename it");
    if (m.title === s.title) return;
    const from = s.title;
    s.setTitle(m.title);
    s.note("renamed", { from, to: m.title, by: me.id });
    app.broadcast({ t: "sessions", list: app.listSessions() });
  },
  session_task(m, { app, s }) {
    if (m.taskId && !app.store.tasks.listTasks().some((t) => t.id === m.taskId)) throw new Error(`unknown task ${m.taskId}`);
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
