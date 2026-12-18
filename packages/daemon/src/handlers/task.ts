import { randomUUID } from "node:crypto";
import type { Handlers } from "./types.js";

/** Tasks, coordination between sessions, and delivery (commit, push, PR, merge). */
export const taskHandlers: Handlers<"task_create" | "task_update" | "task_delete" | "handoff_decide" | "contract_save" | "task_order" | "delivery_inspect" | "delivery_commit" | "delivery_push" | "delivery_pr" | "delivery_merge"> = {
  task_create(m, { app }) {
    const { store } = app;
    const workspace = m.workspaceId ? app.workspaceById(m.workspaceId) : undefined;
    const known = new Set(workspace ? workspace.repoIds : store.listRepos().map((r) => r.id));
    if (m.repoIds.some((id) => !known.has(id))) throw new Error(workspace ? "a repository of the task is not in the workspace" : "unknown repository in task scope");
    store.insertTask({ id: randomUUID().slice(0, 8), title: m.title, description: m.description ?? "", status: "open", repoIds: m.repoIds, createdAt: Date.now(), workspaceId: workspace?.id ?? app.workspaceFor(m.repoIds) });
    app.pushTasks();
  },
  task_update(m, { app }) {
    const { store } = app;
    if (!store.listTasks().some((t) => t.id === m.id)) throw new Error(`unknown task ${m.id}`);
    const known = new Set(store.listRepos().map((r) => r.id));
    if (m.repoIds?.some((id) => !known.has(id))) throw new Error("unknown repository in task scope");
    store.updateTask(m.id, { title: m.title, description: m.description, status: m.status, repoIds: m.repoIds });
    app.pushTasks();
  },
  task_delete(m, { app }) {
    app.store.deleteTask(m.id);
    for (const sess of app.sessions.values()) if (sess.taskId === m.id) sess.setTask(undefined);
    app.pushTasks();
    app.pushHandoffs();
    app.broadcast({ t: "sessions", list: app.listSessions() });
  },
  handoff_decide(m, { app, me }) {
    app.coordinator.decide(m.id, m.decision, m.text, m.reason, me.id);
  },
  contract_save(m, { app, me }) {
    if (!app.store.listTasks().some((t) => t.id === m.taskId)) throw new Error(`unknown task ${m.taskId}`);
    if (app.store.contractVersions(m.taskId).at(-1)?.content === m.content) throw new Error("the contract did not change");
    app.coordinator.saveContract(m.taskId, m.content, m.summary ?? "", m.notify, me.id);
  },
  async task_order(m, { app }) {
    if (!app.store.listTasks().some((t) => t.id === m.taskId)) throw new Error(`unknown task ${m.taskId}`);
    app.store.setTaskOrder(m.taskId, m.order);
    await app.pushDelivery(m.taskId);
  },
  async delivery_inspect(m, { app, ws }) {
    if (!app.store.listTasks().some((t) => t.id === m.taskId)) throw new Error(`unknown task ${m.taskId}`);
    await app.pushDelivery(m.taskId, ws);
  },
  async delivery_commit(m, { app, me }) {
    await app.delivery.commit(m.session, m.mount, m.message, { name: me.name, ...(me.email ? { email: me.email } : {}) });
  },
  async delivery_push(m, { app }) {
    await app.delivery.push(m.session, m.mount, m.remote);
  },
  async delivery_pr(m, { app }) {
    await app.delivery.pullRequest(m.session, m.mount, m.title, m.body, m.ignoreOrder);
  },
  async delivery_merge(m, { app, me }) {
    await app.delivery.merge(m.session, m.mount, m.message, m.ignoreOrder, { name: me.name, ...(me.email ? { email: me.email } : {}) });
  },
};
