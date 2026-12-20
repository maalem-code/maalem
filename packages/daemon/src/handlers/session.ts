import { PROTOCOL_VERSION, type RepoInfo, type UserInfo } from "@maalem/protocol";
import { can } from "../auth.js";
import { DEFAULT_AGENT } from "../builtin.js";
import { applyRecipe, recipeAsksInput, UNATTENDED_MODES } from "@maalem/protocol";
import { randomUUID } from "node:crypto";
import { Session } from "../session.js";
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
    // a recipe of this workspace supplies what the request leaves out (agent, model, mode, prompt, task)
    const recipe = m.recipeId ? app.store.listRecipes().find((r) => r.id === m.recipeId) : undefined;
    if (m.recipeId && (!recipe || recipe.workspaceId !== workspace?.id)) throw new Error("unknown recipe for this workspace");
    if (recipe && recipeAsksInput(recipe) && !m.input?.trim()) throw new Error(`the recipe "${recipe.name}" needs an input (what to do)`);
    if (recipe?.mode && UNATTENDED_MODES.includes(recipe.mode) && !can.manageRepos(me)) throw new Error("only an admin can start a recipe whose agent acts without asking");
    const applied = recipe ? applyRecipe(recipe, m.input) : {};
    const prompt = m.prompt?.trim() ? m.prompt : applied.prompt;
    if (m.racers && !prompt?.trim()) throw new Error("a race needs a prompt: every racer gets the same one");
    const racers = m.racers ?? [{ agent: m.agent ?? recipe?.agent ?? DEFAULT_AGENT, model: recipe?.model as string | undefined }];
    if (m.racers && recipe?.model) for (const r of racers) r.model ??= recipe.model;
    for (const r of racers) {
      const provider = app.extHost.provider(r.agent);
      if (!provider) throw new Error(`unknown agent "${r.agent}" (is its extension enabled?)`);
      const av = await provider.availability?.();
      if (av && !av.ok) throw new Error(`${provider.label} is not available: ${av.reason}`);
    }
    if (m.adopt) {
      if (!can.manageRepos(me)) throw new Error("only an admin can adopt a session kept outside Maalem (it carries the context of another project)");
      if (m.racers) throw new Error("a race cannot adopt a session");
      if (!app.extHost.provider(racers[0]!.agent)?.history) throw new Error(`the agent "${racers[0]!.agent}" cannot adopt sessions`);
    }
    const raceId = m.racers ? randomUUID().slice(0, 8) : undefined;
    const wsId = workspace?.id ?? app.workspaceFor(repos.map((r) => r.id));
    const started: Session[] = [];
    let recipeTask: string | undefined;
    if (!task && applied.taskTitle) {
      recipeTask = randomUUID().slice(0, 8);
      store.insertTask({ id: recipeTask, title: applied.taskTitle, description: "", status: "open", repoIds: repos.map((r) => r.id), createdAt: Date.now(), workspaceId: wsId });
      app.pushTasks();
    }
    try {
      for (const r of racers) {
        const sess = await Session.create(repos, store, app.sessionServices, task?.id ?? recipeTask, me.id, wsId, r.agent, raceId, undefined, m.adopt);
        started.push(sess);
        app.track(sess);
      }
    } catch (err) {
      // a race is all or nothing: do not leave half of it running
      for (const sess of started) {
        await sess.close(true).catch(() => {});
        app.sessions.delete(sess.id);
      }
      if (recipeTask) {
        store.deleteTask(recipeTask);
        app.pushTasks();
      }
      app.broadcast({ t: "sessions", list: app.listSessions() });
      throw err;
    }
    app.broadcast({ t: "sessions", list: app.listSessions() });
    for (const sess of started) app.broadcast({ t: "events", session: sess.id, list: [...sess.events], replay: true });
    started.forEach((sess, i) => {
      if (sess.state !== "idle") return;
      const model = racers[i]?.model;
      const go = async () => {
        if (model) await sess.setConfigOption("model", model).catch((e) => sess.note("error", { message: `could not select the model "${model}": ${e instanceof Error ? e.message : String(e)}` }));
        if (recipe?.mode) await sess.setConfigOption("mode", recipe.mode).catch((e) => sess.note("error", { message: `could not select the mode "${recipe.mode}": ${e instanceof Error ? e.message : String(e)}` }));
        if (prompt) await sess.prompt(prompt, undefined, me.id);
      };
      go().catch(fail);
    });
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
