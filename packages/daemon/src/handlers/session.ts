import { earlierBatches } from "../replay.js";
import { toolImages } from "../tool-images.js";
import { createHash } from "node:crypto";
import { keepRace } from "../keep-race.js";
import { reviewDiff } from "../review-diff.js";
import { PROTOCOL_VERSION, isAdminRole, canUseMode, forbidden, notFound, type UserInfo } from "@maalem/protocol";
import { can } from "../auth.js";
import { Session } from "../session.js";
import { kickOff, planStart, startSessions } from "../start-sessions.js";
import type { Handlers } from "./types.js";

/** Only whoever queued a prompt, or an admin, may take it back or reorder it. */
function ownQueued(s: Session, id: string, me: UserInfo): void {
  const q = s.queued.find((x) => x.id === id);
  if (!q) throw new Error("this prompt is no longer queued");
  if (!isAdminRole(me.role) && q.by !== me.id) throw forbidden("only the author of the message or an admin can remove or move it");
}

/** Starting, driving and closing sessions, and reading what they produced. */
export const sessionHandlers: Handlers<"hello" | "create" | "race_keep" | "prompt" | "prompt_cancel" | "prompt_move" | "check_run" | "permission" | "cancel" | "resume" | "agent_login" | "diff" | "review_diff" | "files" | "search" | "file" | "tool_images" | "log_earlier" | "session_config" | "ping" | "quota_status" | "session_task" | "session_rename" | "close"> = {
  hello(m, { app, ws, reply }) {
    // a page built for another protocol must not be served: it would misread what it gets (no version = a script, accepted)
    if (m.protocol !== undefined && m.protocol !== PROTOCOL_VERSION) {
      app.scopes.set(ws, ""); // such a page gets no workspace data at all
      return reply({ t: "incompatible", server: PROTOCOL_VERSION, client: m.protocol });
    }
    // On (re)connect and on every workspace switch: scope the page and replay what it has not seen yet.
    app.syncPage(ws, m.workspaceId, m.cursors, m.focus, m.recent);
    app.pushKept(ws);
  },
  async create(m, { app, me, fail, reply }) {
    const { store } = app;
    // the page waits for this answer: a failure gives one too, and the error itself goes out as usual
    const refused = (err: unknown): never => {
      if (m.ref) reply({ t: "created", ref: m.ref });
      throw err;
    };
    const plan = await planStart(m, me, {
      tasks: () => store.tasks.listTasks(), repos: () => store.workspaces.listRepos(), recipes: () => store.governance.listRecipes(),
      workspaceById: app.workspaceById, registerRepo: app.registerRepo, defaultRepo: app.defaultRepo, provider: (id) => app.extHost.provider(id),
    }).catch(refused);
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
      create: (o) => Session.create(o.repos, store, app.sessionServices, o.taskId, me.id, o.workspaceId, o.agent, o.raceId, undefined, o.adopt ? { id: o.adopt, carry: o.carry } : undefined),
      track: (s) => app.track(s),
      forget: (s) => app.sessions.delete(s.id),
    }).catch((err) => {
      app.broadcast({ t: "sessions", list: app.listSessions() });
      return refused(err);
    });
    app.broadcast({ t: "sessions", list: app.listSessions() });
    for (const sess of started) app.broadcast({ t: "events", session: sess.id, list: [...sess.events], replay: true });
    if (plan.adopt) app.pushKept(); // the kept copy says which session goes on with it
    if (m.ref && started[0]) reply({ t: "created", ref: m.ref, session: started[0].id });
    kickOff(started, plan, me.id, fail);
  },
  async race_keep(_m, { app, me, s }) {
    await keepRace(s, me, {
      sessions: () => app.sessions.values(),
      canRemove: can.removeSession,
      discard: async (o) => {
        await o.close(true);
        app.sessions.delete(o.id);
        app.coordinator.forget(o.id);
      },
    });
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
  agent_login(m, { me, s }) {
    if (!isAdminRole(me.role)) throw forbidden("only an admin can sign an agent in on this machine");
    s.startLogin(m.method, me.id);
  },
  async diff(_m, { s, reply }) {
    reply({ t: "diff", session: s.id, parts: await s.diff() });
  },
  async review_diff(m, { s, reply }) {
    const answer = { t: "review_diff" as const, session: s.id, ref: m.ref };
    try {
      reply({ ...answer, ...(await reviewDiff(s.mounts, s.events, m.scope, m.seq)) });
    } catch (err) {
      reply({ ...answer, parts: [], commits: [], error: err instanceof Error ? err.message : String(err) });
    }
  },
  async files(m, { s, reply }) {
    const { files, changed } = await s.listFiles();
    const tag = createHash("sha1").update(files.join("\0")).digest("base64url");
    reply({ t: "files", session: s.id, tag, changed, ...(m.known === tag ? {} : { files }) });
  },
  tool_images(m, { app, s, reply }) {
    reply({ t: "tool_images", session: s.id, toolCallId: m.toolCallId, images: toolImages(app.store.events.loadToolUpdates(s.id, m.toolCallId), m.toolCallId) });
  },
  log_earlier(m, { s, reply }) {
    const batches = earlierBatches(s.events, m.before);
    // nothing to send still gets an answer: the page is waiting for one
    for (const b of batches.length ? batches : [{ list: [], left: 0 }]) reply({ t: "log_earlier", session: s.id, list: b.list, left: b.left });
  },
  async search(m, { s, reply }) {
    reply({ t: "search_result", id: m.id, ...(await s.searchFiles(m)) });
  },
  async file(m, { s, reply }) {
    reply({ t: "file", session: s.id, path: m.path, ...(await s.readWorktreeFile(m.path)) });
  },
  async session_config(m, { app, me, s }) {
    // Maalem is about control: only an admin may switch the agent to a mode that stops asking or decides for itself.
    if (m.configId === "mode" && !canUseMode(m.value, can.manageRepos(me)))
      throw forbidden("only an admin can let the agent act without asking");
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
    if (!can.removeSession(me, s.createdBy)) throw forbidden("only the person who started a session (or an admin) can rename it");
    if (m.title === s.title) return;
    s.rename(m.title, me.id);
    app.broadcast({ t: "sessions", list: app.listSessions() });
  },
  session_task(m, { app, s }) {
    if (m.taskId && !app.store.tasks.listTasks().some((t) => t.id === m.taskId)) throw notFound(`unknown task ${m.taskId}`);
    s.setTask(m.taskId ?? undefined);
    app.broadcast({ t: "sessions", list: app.listSessions() });
    if (m.taskId) void app.pushDelivery(m.taskId);
  },
  async close(m, { app, me, s }) {
    if (m.remove && !can.removeSession(me, s.createdBy)) throw forbidden("only the person who started a session (or an admin) can remove it");
    await s.close(Boolean(m.remove));
    if (s.adoptedId) app.pushKept();
    if (m.remove) {
      app.sessions.delete(s.id);
      app.coordinator.forget(s.id);
      app.pushHandoffs();
      app.pushLinks();
      if (s.taskId) void app.pushDelivery(s.taskId);
    }
    app.broadcast({ t: "sessions", list: app.listSessions() });
  },
};
