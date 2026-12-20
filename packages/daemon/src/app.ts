import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import os from "node:os";
import type { RepoInfo, ServerMessage, SettingDef, UserInfo } from "@maalem/protocol";
import { budgetState, CORE_SETTINGS, foldUsage, resolveSetting, weekStart, type BudgetState } from "@maalem/protocol";
import type { WebSocket } from "ws";
import { Team } from "./auth.js";
import { BUILTIN } from "./builtin.js";
import { Coordinator } from "./coordination.js";
import { DeliveryService } from "./delivery.js";
import { ExtensionHost, readConfig } from "./extensions.js";
import { repoRootOf } from "./git.js";
import { type ScopeLookup, scopeMessage } from "./scope.js";
import { Session, type SessionServices } from "./session.js";
import { Store, repoNameFromPath } from "./store.js";
import { slimEvent } from "./slim.js";

/**
 * Everything the daemon holds in memory, and the helpers that read or change it.
 * main.ts owns the network (HTTP, WebSocket); handlers/ own what each client message does; this owns the state.
 */
const MAX_AGENT_COMMENTS = 15;

export interface App {
  port: number;
  defaultRepo: string;
  store: Store;
  /** What every session needs from the daemon around it (agents, rules, budgets, confinement). */
  sessionServices: SessionServices;
  team: Team;
  sessions: Map<string, Session>;
  /** Open pages. */
  clients: Set<WebSocket>;
  /** Who is behind each open page. */
  who: Map<WebSocket, UserInfo>;
  coordinator: Coordinator;
  delivery: DeliveryService;
  extHost: ExtensionHost;
  /** Set when this start created the first admin. */
  bootstrapToken: string | undefined;

  /** Sends to one page, minus what its workspace scope hides (see scope.ts). */
  send(ws: WebSocket, msg: ServerMessage): void;
  /** The workspace each page opened; absent until its `hello`. */
  scopes: Map<WebSocket, string | undefined>;
  /** Sends a page the sessions, tasks, handoffs and contracts of its workspace, and replays the events it has not seen. */
  syncPage(ws: WebSocket, scope: string | undefined, cursors: Record<string, number>): void;
  broadcast(msg: ServerMessage): void;
  usersNow(): UserInfo[];
  pushUsers(): void;
  settingSchema(): SettingDef[];
  settingsFor(u: UserInfo): ServerMessage;
  pushSettings(only?: { user?: string }): void;
  dropUser(id: string, except?: WebSocket): void;
  pushComments(sid: string): void;
  pushHandoffs(): void;
  pushContract(taskId: string): void;
  pushDelivery(taskId: string, only?: WebSocket): Promise<void>;
  pushRepos(): void;
  pushWorkspaces(): void;
  pushTasks(): void;
  pushRules(): void;
  pushChecks(): void;
  pushRecipes(): void;
  pushLinks(): void;
  /** The value in force of a boolean/number/string setting for a workspace (workspace layer over application over default). */
  workspaceSetting<T extends boolean | number | string>(workspaceId: string | undefined, key: string): T | undefined;
  listSessions(): ReturnType<Session["summary"]>[];
  sessionDirs(s: Session): string[];
  registerRepo(p: string): Promise<RepoInfo>;
  workspaceFor(repoIds: string[], fallbackName?: string): string;
  workspaceById(id: string): ReturnType<Store["listWorkspaces"]>[number];
  repoById(id: string): RepoInfo;
  /** Starts tracking a session: its events and state changes reach every page. */
  track(s: Session): void;
}

/** At most this many sessions are brought back at start (each one is an agent process). */
const RESUME_MAX = 8;

export async function createApp(opts: { port: number; defaultRepo: string }): Promise<App> {
  const store = new Store();
  const sessions = new Map<string, Session>();
  const clients = new Set<WebSocket>();
  const who = new Map<WebSocket, UserInfo>();
  const team = new Team(store, store.dataDir);
  const bootstrapToken = team.bootstrap(process.env.MAALEM_OWNER?.trim() || os.userInfo().username || "owner");

  const scopes = new Map<WebSocket, string | undefined>();
  const look: ScopeLookup = {
    sessionWorkspace: (id) => sessions.get(id)?.workspaceId,
    taskWorkspace: (id) => store.listTasks().find((t) => t.id === id)?.workspaceId,
  };
  const send = (ws: WebSocket, msg: ServerMessage) => {
    if (ws.readyState !== ws.OPEN) return;
    const out = scopeMessage(msg, scopes.get(ws), look);
    if (out) ws.send(JSON.stringify(out.t === "event" ? { ...out, ev: slimEvent(out.ev) } : out.t === "events" ? { ...out, list: out.list.map(slimEvent) } : out));
  };
  const syncPage = (ws: WebSocket, scope: string | undefined, cursors: Record<string, number>) => {
    scopes.set(ws, scope);
    send(ws, { t: "tasks", list: store.listTasks() });
    send(ws, { t: "handoffs", list: store.listHandoffs() });
    send(ws, { t: "rules", list: store.listRules() });
    send(ws, { t: "checks", list: store.listChecks() });
    send(ws, { t: "recipes", list: store.listRecipes() });
    send(ws, { t: "links", list: store.listLinks() });
    for (const t of store.listTasks()) send(ws, { t: "contract", taskId: t.id, versions: store.contractVersions(t.id) });
    send(ws, { t: "sessions", list: listSessions() });
    for (const sess of sessions.values()) {
      const after = cursors[sess.id] ?? 0;
      const fresh = sess.events.filter((ev) => ev.seq > after);
      if (fresh.length) send(ws, { t: "events", session: sess.id, list: fresh, replay: true });
      send(ws, { t: "comments", session: sess.id, list: store.listComments(sess.id) });
    }
  };
  const broadcast = (msg: ServerMessage) => clients.forEach((c) => send(c, msg));
  const usersNow = (): UserInfo[] => {
    const online = new Set([...who.values()].map((u) => u.id));
    return store.listUsers().map((u) => ({ ...u, online: online.has(u.id) }));
  };
  const listSessions = () => [...sessions.values()].map((s) => s.summary());
  const sessionDirs = (s: Session) => [...new Set([s.cwd, ...s.mounts.map((m) => m.dir)])];

  const pushComments = (sid: string) => broadcast({ t: "comments", session: sid, list: store.listComments(sid) });
  const pushHandoffs = () => broadcast({ t: "handoffs", list: store.listHandoffs() });
  const pushContract = (taskId: string) => broadcast({ t: "contract", taskId, versions: store.contractVersions(taskId) });
  const pushRepos = () => broadcast({ t: "repos", list: store.listRepos() });
  const pushWorkspaces = () => broadcast({ t: "workspaces", list: store.listWorkspaces() });
  const pushRecipes = () => broadcast({ t: "recipes", list: store.listRecipes() });
  const pushLinks = () => broadcast({ t: "links", list: store.listLinks() });
  const pushChecks = () => broadcast({ t: "checks", list: store.listChecks() });
  const pushRules = () => broadcast({ t: "rules", list: store.listRules() });
  const pushTasks = () => broadcast({ t: "tasks", list: store.listTasks() });

  const coordinator = new Coordinator({
    store,
    session: (id) => sessions.get(id),
    sessions: () => [...sessions.values()],
    workspaceName: (id) => store.listWorkspaces().find((w) => w.id === id)?.name,
    directBetweenLinked: (w) => workspaceSetting<boolean>(w, "coordination.linkedDirect") === true,
    taskTitle: (id) => store.listTasks().find((t) => t.id === id)?.title ?? id,
    baseUrl: `http://127.0.0.1:${opts.port}`, // agents are local, whatever interface the UI is served on
    proposeComment: async (reviewer, c) => {
      const target = reviewer.reviewOf ? sessions.get(reviewer.reviewOf) : undefined;
      if (!target) return "The session you review no longer exists.";
      const by = `agent:${reviewer.id}`;
      if (store.listComments(target.id).filter((x) => x.author === by).length >= MAX_AGENT_COMMENTS) return `You already wrote ${MAX_AGENT_COMMENTS} comments: stop here.`;
      // only lines of files the diff touches: a reviewer cannot attach text to arbitrary files
      const parts = await target.diff();
      const known = new Set(parts.flatMap((p) => [...p.diff.matchAll(/^diff --git a\/(.+?) b\/(.+)$/gm)].map((m) => (parts.length > 1 ? `${p.mount}/${m[2]}` : m[2]!))));
      if (!known.has(c.path)) return `"${c.path}" is not a file of the diff. Files: ${[...known].slice(0, 20).join(", ") || "(none)"}`;
      store.insertComment({ id: randomUUID(), session: target.id, path: c.path, side: c.side, line: c.line, lineText: c.lineText, text: c.text.trim(), status: "proposed", createdAt: Date.now(), author: by });
      pushComments(target.id);
      target.note("review_comment", { path: c.path, line: c.line, side: c.side, text: c.text.slice(0, 500), by, proposed: true });
      return undefined;
    },
    changed: ({ handoffs, contractOf, sessions: sess }) => {
      if (handoffs) pushHandoffs();
      if (contractOf) pushContract(contractOf);
      if (sess) broadcast({ t: "sessions", list: listSessions() });
    },
  });

  const delivery: DeliveryService = new DeliveryService({
    store,
    session: (id) => sessions.get(id),
    tasks: () => store.listTasks(),
    changed: (taskId) => {
      if (taskId) void pushDelivery(taskId);
    },
  });
  const pushDelivery = async (taskId: string, only?: WebSocket) => {
    const items = await delivery.items(taskId).catch(() => []);
    const msg: ServerMessage = { t: "delivery", taskId, items };
    if (only) send(only, msg);
    else broadcast(msg);
  };

  // Extensions: agents and everything else that is not the core (see docs/EXTENSIONS.md).
  const extHost = new ExtensionHost({
    dataDir: store.dataDir,
    sessionDirs: (id) => {
      const s = sessions.get(id);
      return s ? sessionDirs(s) : [];
    },
    repos: () => store.listRepos().map((r) => ({ id: r.id, name: r.name, path: r.path })),
    log: (m) => console.log(`maalem: ${m}`),
  });
  await extHost.load(BUILTIN, await readConfig(store.dataDir));

  // Settings: the registry is the core's plus the extensions'; the user layer is the receiver's own.
  const settingSchema = () => [...CORE_SETTINGS, ...extHost.settings()];
  const workspaceSetting = <T extends boolean | number | string>(workspaceId: string | undefined, key: string): T | undefined => {
    const def = settingSchema().find((d) => d.key === key);
    if (!def) return undefined;
    return resolveSetting(def, { application: store.settingsOf("application", ""), ...(workspaceId ? { workspace: store.settingsOf("workspace", workspaceId) } : {}) }).value as T;
  };
  const settingsFor = (u: UserInfo): ServerMessage => ({ t: "settings", schema: settingSchema(), application: store.settingsOf("application", ""), user: store.settingsOf("user", u.id), workspaces: store.allWorkspaceSettings() });
  const pushSettings = (only?: { user?: string }) => {
    for (const [w, u] of who) if (!only?.user || u.id === only.user) send(w, settingsFor(u));
  };
  /** Close the pages of a user whose token just stopped being valid (not the one that asked, if it is them). */
  const dropUser = (id: string, except?: WebSocket) => {
    for (const [w, u] of who) if (u.id === id && w !== except) w.close(4401, "token changed");
  };

  /** Register a git repository once (by its top-level path); returns the existing entry if already known. */
  async function registerRepo(p: string): Promise<RepoInfo> {
    const root = await repoRootOf(p).catch(() => {
      throw new Error(`not a git repository: ${p}`);
    });
    const known = store.listRepos();
    const existing = known.find((r) => r.path === root);
    if (existing) return existing;
    const base = repoNameFromPath(root);
    let name = base;
    for (let i = 2; known.some((r) => r.name === name); i++) name = `${base}-${i}`;
    const repo: RepoInfo = { id: randomUUID().slice(0, 8), name, path: root, createdAt: Date.now() };
    store.insertRepo(repo);
    pushRepos();
    return repo;
  }
  /**
   * The workspace holding all of these repositories (the tightest one), or a new one named after them.
   * Keeps callers that predate workspaces (scripts, `--repo`) working, and adopts old data.
   */
  function workspaceFor(repoIds: string[], fallbackName = "Espace par défaut"): string {
    const all = store.listWorkspaces();
    const fits = all.filter((w) => repoIds.every((id) => w.repoIds.includes(id))).sort((a, b) => a.repoIds.length - b.repoIds.length);
    if (fits[0]) return fits[0].id;
    const names = repoIds.map((id) => store.listRepos().find((r) => r.id === id)?.name).filter(Boolean);
    let name = names.join(" + ") || fallbackName;
    for (let i = 2; all.some((w) => w.name === name); i++) name = `${names.join(" + ") || fallbackName} (${i})`;
    const id = randomUUID().slice(0, 8);
    store.insertWorkspace({ id, name, createdAt: Date.now() });
    for (const r of repoIds) store.addWorkspaceRepo(id, r);
    pushWorkspaces();
    return id;
  }
  const workspaceById = (id: string) => {
    const w = store.listWorkspaces().find((x) => x.id === id);
    if (!w) throw new Error(`unknown workspace ${id}`);
    return w;
  };
  const repoById = (id: string): RepoInfo => {
    const r = store.listRepos().find((x) => x.id === id);
    if (!r) throw new Error(`unknown repository ${id}`);
    if (!existsSync(r.path)) throw new Error(`the folder ${r.path} no longer exists`);
    return r;
  };

  // Debounced live diff refresh, so the Review tab follows the agent in real time.
  const diffTimers = new Map<string, NodeJS.Timeout>();
  function scheduleDiff(s: Session, delay = 400) {
    clearTimeout(diffTimers.get(s.id));
    diffTimers.set(
      s.id,
      setTimeout(async () => {
        try {
          broadcast({ t: "diff", session: s.id, parts: await s.diff() });
        } catch {
          /* worktree may be gone */
        }
      }, delay),
    );
  }
  // ---- budgets: cost per session and per workspace week, from the usage the agents report
  const usageCache = new Map<string, { n: number; usage: ReturnType<typeof foldUsage> }>();
  const usageOf = (s: Session) => {
    const hit = usageCache.get(s.id);
    if (hit && hit.n === s.events.length) return hit.usage;
    const usage = foldUsage(s.events);
    usageCache.set(s.id, { n: s.events.length, usage });
    return usage;
  };
  const money = (n: number, cur: string) => new Intl.NumberFormat("fr-FR", { style: "currency", currency: cur, maximumFractionDigits: 2 }).format(n);
  interface BudgetView { scope: "session" | "week"; used: number; limit: number; state: BudgetState; currency: string; week: number }
  const budgetsOf = (s: Session): { views: BudgetView[]; mode: string; warnAt: number } => {
    const w = s.workspaceId;
    const num = (k: string) => workspaceSetting<number>(w, k) ?? 0;
    const warnAt = workspaceSetting<number>(w, "budget.warnAt") ?? 80;
    const mode = workspaceSetting<string>(w, "budget.mode") ?? "stop";
    const mine = usageOf(s);
    const wk = weekStart(Date.now());
    const week = [...sessions.values()].filter((x) => x.workspaceId === w).reduce((n, x) => n + usageOf(x).entries.filter((e) => e.ts >= wk).reduce((c, e) => c + e.cost, 0), 0);
    return {
      mode, warnAt,
      views: [
        { scope: "session", used: mine.cost, limit: num("budget.session.cost"), state: budgetState(mine.cost, num("budget.session.cost"), warnAt), currency: mine.currency, week: 0 },
        { scope: "week", used: week, limit: num("budget.weekly.cost"), state: budgetState(week, num("budget.weekly.cost"), warnAt), currency: mine.currency, week: wk },
      ],
    };
  };
  const sessionServices: SessionServices = {
    dataDir: store.dataDir,
    agentFor: (id) => extHost.provider(id),
    mcpServersFor: (id) => [coordinator.mcpServer(id)],
    onQuota: (pools) => broadcast({ t: "quota", pools }),
    rulesFor: (w) => (w ? store.listRules().filter((r) => r.workspaceId === w) : []),
    isOwnTool: (params) => coordinator.isOwnTool(params),
    confinementMode: (s) => (workspaceSetting<string>(s.workspaceId, "agents.confinement") === "files" ? "files" : "off"),
    budgetBlock: (s) => {
      const { views, mode } = budgetsOf(s);
      if (mode !== "stop") return undefined;
      const v = views.find((x) => x.state === "reached");
      return v ? `Budget atteint (${money(v.used, v.currency)} sur ${money(v.limit, v.currency)} ${v.scope === "week" ? "cette semaine pour le workspace" : "pour cette session"}) : un admin peut le relever dans les paramètres du workspace.` : undefined;
    },
  };
  /** Says once per budget and level that it is near or used up, and stops a running turn when the mode is « stop ». */
  function checkBudgets(s: Session) {
    const { views, mode } = budgetsOf(s);
    for (const v of views) {
      if (v.state !== "warn" && v.state !== "reached") continue;
      const kind = v.state === "warn" ? "budget_warning" : "budget_reached";
      const said = s.events.some((e) => e.kind === kind && (e.data as { scope?: string; limit?: number; week?: number }).scope === v.scope && (e.data as { limit?: number }).limit === v.limit && (e.data as { week?: number }).week === v.week);
      if (!said) s.note(kind, { scope: v.scope, used: v.used, limit: v.limit, currency: v.currency, week: v.week, mode });
      if (v.state === "reached" && mode === "stop" && (s.state === "working" || s.state === "waiting-approval")) s.cancel().catch(() => {});
    }
  }

  function track(s: Session) {
    sessions.set(s.id, s);
    s.onTitle = () => broadcast({ t: "sessions", list: listSessions() });
    s.onEvent((ev) => {
      broadcast({ t: "event", session: s.id, ev });
      if (ev.kind.startsWith("prompt_")) broadcast({ t: "sessions", list: listSessions() }); // the queue length is part of the summary
      if (ev.kind === "fs_write" || ev.kind === "turn_end") scheduleDiff(s);
      if (ev.kind === "turn_end" || (ev.kind === "update" && (ev.data as { sessionUpdate?: string }).sessionUpdate === "usage_update")) checkBudgets(s);
      if (ev.kind === "turn_end" && s.workspaceId && workspaceSetting<boolean>(s.workspaceId, "checks.runOnTurnEnd")) {
        const defs = store.listChecks().filter((c) => c.workspaceId === s.workspaceId);
        if (defs.length) s.runChecks(defs).catch((e) => console.warn(`maalem: checks of ${s.id}: ${e instanceof Error ? e.message : e}`));
      }
      if (ev.kind === "update") {
        const u = ev.data as { sessionUpdate?: string; status?: string };
        if (u.sessionUpdate === "tool_call_update" && u.status === "completed") scheduleDiff(s, 800);
      }
    });
    s.onState(() => {
      broadcast({ t: "sessions", list: listSessions() });
      if (s.state === "idle" && !s.drainQueue()) void coordinator.deliver(s); // the human's queued prompts go first; approved messages from other sessions wait for a free moment
    });
  }

  const app: App = {
    port: opts.port, defaultRepo: opts.defaultRepo, store, sessionServices, team, sessions, clients, who, coordinator, delivery, extHost, bootstrapToken,
    send, scopes, syncPage, broadcast, usersNow, pushUsers: () => broadcast({ t: "users", list: usersNow() }), settingSchema, settingsFor, pushSettings, dropUser,
    pushComments, pushHandoffs, pushContract, pushDelivery, pushRepos, pushWorkspaces, pushTasks, pushRules, pushChecks, pushRecipes, pushLinks, workspaceSetting, listSessions, sessionDirs,
    registerRepo, workspaceFor, workspaceById, repoById, track,
  };

  // Bring back every session that was persisted: they start `suspended` (no agent process yet).
  for (const row of store.listSessions()) track(Session.restore(row, store, sessionServices));
  // The ones that had an agent running when the daemon stopped come back on their own (workspace setting
  // `sessions.resumeOnStart`), a few at a time and at most `RESUME_MAX`: every one starts an agent process.
  const toResume = [...sessions.values()].filter((s) => s.state === "suspended" && s.wasActiveAtShutdown && !s.reviewOf && workspaceSetting<boolean>(s.workspaceId, "sessions.resumeOnStart") !== false);
  const lastTs = (s: Session) => s.events[s.events.length - 1]?.ts ?? 0;
  toResume.sort((a, b) => lastTs(b) - lastTs(a));
  void (async () => {
    for (const s of toResume.slice(0, RESUME_MAX)) {
      await s.resume().catch((e) => console.warn(`could not bring back session ${s.id.slice(0, 8)}: ${e instanceof Error ? e.message : e}`));
    }
  })();
  // Data from before workspaces: group each session / task under a workspace made of its repositories.
  for (const sess of sessions.values()) if (!sess.workspaceId) sess.setWorkspace(workspaceFor(sess.mounts.map((m) => m.repoId)));
  for (const t of store.listTasks()) if (!t.workspaceId) store.setTaskWorkspace(t.id, workspaceFor(t.repoIds));
  if (opts.defaultRepo) await registerRepo(opts.defaultRepo).then((r) => workspaceFor([r.id], r.name)).catch((e) => console.warn(`default repo ignored: ${e instanceof Error ? e.message : e}`));
  return app;
}
