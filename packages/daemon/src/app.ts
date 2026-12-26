import { isAdminRole, notFound } from "@maalem/protocol";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { RepoInfo, ServerMessage, SettingDef, UserInfo, WorkspaceInfo } from "@maalem/protocol";
import { CORE_SETTINGS, PROTOCOL_VERSION, resolveSetting } from "@maalem/protocol";
import type { WebSocket } from "ws";
import { Team } from "./auth.js";
import { BUILTIN, DEFAULT_AGENT } from "./builtin.js";
import { Coordinator } from "./coordination.js";
import { DeliveryService } from "./delivery.js";
import { ExtensionHost, readConfig } from "./extensions.js";
import { repoRootOf } from "./git.js";
import { type ScopeLookup, scopeMessage } from "./scope.js";
import { BudgetService } from "./budgets.js";
import { WorkspaceService } from "./workspaces.js";
import { ReviewService } from "./review-service.js";
import { KeptSessions } from "./kept-sessions.js";
import { RelayClient, type PeerSocket } from "./relay-client.js";
import { ChecksPolicy } from "./checks-policy.js";
import { Bus, projector, reactor } from "./bus.js";
import type { AgentLauncher } from "./agent-link.js";
import { Session, type SessionServices } from "./session.js";
import { Store, repoNameFromPath } from "./store.js";
import { REPLAY_RECENT, replayBatches } from "./replay.js";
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
  /** The workspace's rules about checks (run on turn end, gate before landing a branch). */
  checksPolicy: ChecksPolicy;
  /** The link to a hosted service (sign-in with GitHub, reaching this daemon from a phone). Off until an admin pairs it. */
  relay: RelayClient;
  /** The network layer says how a page arriving through the service is served (set by `main.ts`). */
  setPeerAttach(fn: (sock: PeerSocket, user: UserInfo) => void): void;
  /** Review comments, sending them to the agent, and asking an agent to review. */
  review: ReviewService<Session, Session>;
  /** The copies of outside sessions a person asked to keep. */
  kept: KeptSessions;
  /** Tells the admins what is kept (or one page, when it says hello). */
  pushKept(only?: WebSocket): void;
  /** The Maalem sessions that are not closed and go on with one of the agent's own, by the agent's id for it. */
  goingOn(agent: string): Map<string, string>;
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
  syncPage(ws: WebSocket, scope: string | undefined, cursors: Record<string, number>, focus?: string, recent?: boolean): void;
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
  previewRelevance(dirs: string[]): Promise<Map<string, boolean>>;
  registerRepo(p: string): Promise<RepoInfo>;
  /** Workspace rules: create, rename, delete, compose, and the workspace a legacy caller lands in. */
  workspaces: WorkspaceService;
  workspaceFor(repoIds: string[], fallbackName?: string): string;
  workspaceById(id: string): WorkspaceInfo;
  repoById(id: string): RepoInfo;
  /** Starts tracking a session: its events and state changes reach every page. */
  track(s: Session): void;
}

/** At most this many sessions are brought back at start (each one is an agent process). */
const RESUME_MAX = 8;
/** How often the kept copies of outside sessions are brought up to date. */
const REFRESH_KEPT_MS = 6 * 3_600_000;

export async function createApp(opts: { port: number; defaultRepo: string; /** Starts agents (tests hand in an in-memory one). */ launchAgent?: AgentLauncher }): Promise<App> {
  const store = new Store();
  const sessions = new Map<string, Session>();
  const clients = new Set<WebSocket>();
  const who = new Map<WebSocket, UserInfo>();
  const team = new Team(store, store.dataDir);
  const bootstrapToken = team.bootstrap(process.env.MAALEM_OWNER?.trim() || os.userInfo().username || "owner");

  const scopes = new Map<WebSocket, string | undefined>();
  const look: ScopeLookup = {
    sessionWorkspace: (id) => sessions.get(id)?.workspaceId,
    taskWorkspace: (id) => store.tasks.workspaceOf(id),
  };
  const send = (ws: WebSocket, msg: ServerMessage) => {
    if (ws.readyState !== ws.OPEN) return;
    const out = scopeMessage(msg, scopes.get(ws), look);
    if (out) ws.send(JSON.stringify(out.t === "event" ? { ...out, ev: slimEvent(out.ev) } : out.t === "events" ? { ...out, list: out.list.map(slimEvent) } : out));
  };
  const syncPage = (ws: WebSocket, scope: string | undefined, cursors: Record<string, number>, focus?: string, recent?: boolean) => {
    scopes.set(ws, scope);
    send(ws, { t: "tasks", list: store.tasks.listTasks() });
    send(ws, { t: "handoffs", list: store.coordination.listHandoffs() });
    send(ws, { t: "rules", list: store.governance.listRules() });
    send(ws, { t: "checks", list: store.governance.listChecks() });
    send(ws, { t: "recipes", list: store.governance.listRecipes() });
    send(ws, { t: "links", list: store.governance.listLinks() });
    for (const t of store.tasks.listTasks()) send(ws, { t: "contract", taskId: t.id, versions: store.coordination.contractVersions(t.id) });
    send(ws, { t: "sessions", list: listSessions() });
    // the session on screen first, then the most recently active ones
    const lastTs = (s: Session) => s.events[s.events.length - 1]?.ts ?? 0;
    const order = [...sessions.values()].sort((a, b) => Number(b.id === focus) - Number(a.id === focus) || lastTs(b) - lastTs(a));
    for (const sess of order) {
      // another workspace's log would be dropped by `send` anyway: not worth cutting up
      if (scope === undefined || sess.workspaceId === scope) for (const batch of replayBatches(sess.events, cursors[sess.id] ?? 0, recent ? { recent: REPLAY_RECENT } : {})) send(ws, { t: "events", session: sess.id, ...batch, replay: true });
      send(ws, { t: "comments", session: sess.id, list: store.comments.listComments(sess.id) });
    }
  };
  const broadcast = (msg: ServerMessage) => clients.forEach((c) => send(c, msg));
  const usersNow = (): UserInfo[] => {
    const online = new Set([...who.values()].map((u) => u.id));
    return store.users.listUsers().map((u) => ({ ...u, online: online.has(u.id) }));
  };
  const listSessions = () => [...sessions.values()].map((s) => s.summary());
  const sessionDirs = (s: Session) => [...new Set([s.cwd, ...s.mounts.map((m) => m.dir)])];

  const pushComments = (sid: string) => broadcast({ t: "comments", session: sid, list: store.comments.listComments(sid) });
  const pushHandoffs = () => broadcast({ t: "handoffs", list: store.coordination.listHandoffs() });
  const pushContract = (taskId: string) => broadcast({ t: "contract", taskId, versions: store.coordination.contractVersions(taskId) });
  const pushRepos = () => broadcast({ t: "repos", list: store.workspaces.listRepos() });
  const pushWorkspaces = () => broadcast({ t: "workspaces", list: store.workspaces.listWorkspaces() });
  const pushRecipes = () => broadcast({ t: "recipes", list: store.governance.listRecipes() });
  const pushLinks = () => broadcast({ t: "links", list: store.governance.listLinks() });
  const pushChecks = () => broadcast({ t: "checks", list: store.governance.listChecks() });
  const pushRules = () => broadcast({ t: "rules", list: store.governance.listRules() });
  const pushTasks = () => broadcast({ t: "tasks", list: store.tasks.listTasks() });

  const coordinator = new Coordinator({
    store,
    session: (id) => sessions.get(id),
    sessions: () => [...sessions.values()],
    workspaceName: (id) => store.workspaces.listWorkspaces().find((w) => w.id === id)?.name,
    directBetweenLinked: (w) => workspaceSetting<boolean>(w, "coordination.linkedDirect") === true,
    taskTitle: (id) => store.tasks.listTasks().find((t) => t.id === id)?.title ?? id,
    baseUrl: `http://127.0.0.1:${opts.port}`, // agents are local, whatever interface the UI is served on
    proposeComment: async (reviewer, c) => {
      const target = reviewer.reviewOf ? sessions.get(reviewer.reviewOf) : undefined;
      if (!target) return "The session you review no longer exists.";
      const by = `agent:${reviewer.id}`;
      if (store.comments.listComments(target.id).filter((x) => x.author === by).length >= MAX_AGENT_COMMENTS) return `You already wrote ${MAX_AGENT_COMMENTS} comments: stop here.`;
      // only lines of files the diff touches: a reviewer cannot attach text to arbitrary files
      const parts = await target.diff();
      const known = new Set(parts.flatMap((p) => [...p.diff.matchAll(/^diff --git a\/(.+?) b\/(.+)$/gm)].map((m) => (parts.length > 1 ? `${p.mount}/${m[2]}` : m[2]!))));
      if (!known.has(c.path)) return `"${c.path}" is not a file of the diff. Files: ${[...known].slice(0, 20).join(", ") || "(none)"}`;
      store.comments.insertComment({ id: randomUUID(), session: target.id, path: c.path, side: c.side, line: c.line, lineText: c.lineText, text: c.text.trim(), status: "proposed", createdAt: Date.now(), author: by });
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
    tasks: () => store.tasks.listTasks(),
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
    repos: () => store.workspaces.listRepos().map((r) => ({ id: r.id, name: r.name, path: r.path })),
    log: (m) => console.log(`maalem: ${m}`),
  });
  await extHost.load(BUILTIN, await readConfig(store.dataDir));

  // Settings: the registry is the core's plus the extensions'; the user layer is the receiver's own.
  let schemaOf: { ext: SettingDef[]; all: SettingDef[] } | undefined;
  const settingSchema = (): SettingDef[] => {
    const ext = extHost.settings();
    if (schemaOf?.ext !== ext) schemaOf = { ext, all: [...CORE_SETTINGS, ...ext] };
    return schemaOf.all;
  };
  const workspaceSetting = <T extends boolean | number | string>(workspaceId: string | undefined, key: string): T | undefined => {
    const def = settingSchema().find((d) => d.key === key);
    if (!def) return undefined;
    return resolveSetting(def, { application: store.settings.settingsOf("application", ""), ...(workspaceId ? { workspace: store.settings.settingsOf("workspace", workspaceId) } : {}) }).value as T;
  };
  const settingsFor = (u: UserInfo): ServerMessage => ({ t: "settings", schema: settingSchema(), application: store.settings.settingsOf("application", ""), user: store.settings.settingsOf("user", u.id), workspaces: store.settings.allWorkspaceSettings() });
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
    const known = store.workspaces.listRepos();
    const existing = known.find((r) => r.path === root);
    if (existing) return existing;
    const base = repoNameFromPath(root);
    let name = base;
    for (let i = 2; known.some((r) => r.name === name); i++) name = `${base}-${i}`;
    const repo: RepoInfo = { id: randomUUID().slice(0, 8), name, path: root, createdAt: Date.now() };
    store.workspaces.insertRepo(repo);
    pushRepos();
    pushKept(); // some of them may be in it
    return repo;
  }
  const workspaces = new WorkspaceService({
    listWorkspaces: () => store.workspaces.listWorkspaces(),
    listRepos: () => store.workspaces.listRepos(),
    insertWorkspace: (w) => store.workspaces.insertWorkspace(w),
    addWorkspaceRepo: (id, r) => store.workspaces.addWorkspaceRepo(id, r),
    renameWorkspace: (id, name) => store.workspaces.renameWorkspace(id, name),
    removeWorkspaceRepo: (id, r) => store.workspaces.removeWorkspaceRepo(id, r),
    deleteWorkspace: (id) => store.workspaces.deleteWorkspace(id),
    usage: (id) => ({
      sessions: [...sessions.values()].filter((x) => x.workspaceId === id).map((x) => ({ repoIds: x.mounts.map((m) => m.repoId) })),
      tasks: store.tasks.listTasks().filter((t) => t.workspaceId === id).length,
    }),
    changed: pushWorkspaces,
  });
  const workspaceFor = (repoIds: string[], fallbackName?: string) => workspaces.forRepos(repoIds, fallbackName);
  const workspaceById = (id: string) => workspaces.byId(id);
  const repoById = (id: string): RepoInfo => {
    const r = store.workspaces.listRepos().find((x) => x.id === id);
    if (!r) throw notFound(`unknown repository ${id}`);
    if (!existsSync(r.path)) throw notFound(`the folder ${r.path} no longer exists`);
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
  // ---- budgets (see budgets.ts): cost per session and per workspace week
  const checksPolicy = new ChecksPolicy({ defs: (w) => store.governance.listChecks().filter((c) => c.workspaceId === w), setting: (w, k) => workspaceSetting<boolean>(w, k) });
  const review = new ReviewService<Session, Session>({
    comments: { list: (id) => store.comments.listComments(id), insert: (c) => store.comments.insertComment(c), delete: (id, c) => store.comments.deleteComment(id, c), setStatus: (id, ids, st) => store.comments.setCommentStatus(id, ids, st) },
    commentsChanged: pushComments,
    provider: (id) => extHost.provider(id),
    defaultAgent: DEFAULT_AGENT,
    startReviewer: async (target, agent, me, title) => {
      const repos = store.workspaces.listRepos().filter((r) => target.mounts.some((x) => x.repoId === r.id));
      const reviewer = await Session.create(repos, store, sessionServices, target.taskId, me.id, target.workspaceId, agent, undefined, target.id);
      reviewer.setTitle(title, "review");
      track(reviewer);
      broadcast({ t: "sessions", list: listSessions() });
      broadcast({ t: "events", session: reviewer.id, list: [...reviewer.events], replay: true });
      return reviewer;
    },
  });
  const goingOn = (agent: string) => {
    const open = [...sessions.values()].filter((s) => s.agentId === agent && s.state !== "closed").sort((a, b) => a.createdAt - b.createdAt);
    const own = new Map(store.sessions.listSessions().map((r) => [r.id, r.acp_session_id]));
    const out = new Map<string, string>();
    // one that was started here is the agent's own as well; one that was imported counts by what it was imported from
    for (const s of open) if (own.get(s.id)) out.set(own.get(s.id)!, s.id);
    for (const s of open) if (s.adoptedId) out.set(s.adoptedId, s.id);
    return out;
  };
  const kept = new KeptSessions({
    dir: path.join(store.dataDir, "kept"),
    history: (agent) => extHost.provider(agent)?.history,
    repos: () => store.workspaces.listRepos(),
    workspaceExists: (id) => store.workspaces.listWorkspaces().some((w) => w.id === id),
    goingOn,
    changed: () => pushKept(),
  });
  await kept.load();
  const pushKept = (only?: WebSocket) => {
    // for admins only, by what the account is now: a page keeps the role it had until it says something
    const to = (only ? [only] : [...clients]).filter((c) => isAdminRole(store.users.getUser(who.get(c)?.id ?? "")?.role));
    if (!to.length) return;
    const busy = kept.busy;
    const msg: ServerMessage = { t: "kept", list: kept.list(), ...(busy ? { busy } : {}) };
    for (const c of to) send(c, msg);
  };
  const budgets = new BudgetService({ sessions: () => sessions.values(), setting: workspaceSetting });
  const sessionServices: SessionServices = {
    dataDir: store.dataDir,
    agentFor: (id) => extHost.provider(id),
    mcpServersFor: (id) => [coordinator.mcpServer(id)],
    onQuota: (pools) => broadcast({ t: "quota", pools }),
    rulesFor: (w) => (w ? store.governance.listRules().filter((r) => r.workspaceId === w) : []),
    isOwnTool: (params, toolName) => coordinator.isOwnTool(params, toolName),
    defaultMode: (w) => {
      const mode = workspaceSetting<string>(w, "sessions.defaultMode");
      return mode === "default" ? undefined : mode;
    },
    confinementMode: (s) => (workspaceSetting<string>(s.workspaceId, "agents.confinement") === "files" ? "files" : "off"),
    budgetBlock: (s) => budgets.block(s),
    keptDir: (agent, id) => kept.dirOf(agent, id),
    ...(opts.launchAgent ? { launchAgent: opts.launchAgent } : {}),
  };
  /** Says once per budget and level that it is near or used up, and stops a running turn when the mode is « stop ». */
  function checkBudgets(s: Session) {
    const { notes, stop } = budgets.check(s);
    for (const n of notes) s.note(n.kind, n.data);
    if (stop) s.cancel().catch(() => {});
  }

  const bus = new Bus();
  bus.subscribe(projector({ broadcast, listSessions }));
  bus.subscribe(
    reactor((sid, r) => {
      const s = sessions.get(sid);
      if (!s) return;
      switch (r.do) {
        case "refresh_diff": scheduleDiff(s, r.delay); break;
        case "check_budgets": checkBudgets(s); break;
        case "run_checks": {
          const defs = checksPolicy.runOnTurnEnd(s);
          if (defs.length) s.runChecks(defs).catch((e) => console.warn(`maalem: checks of ${s.id}: ${e instanceof Error ? e.message : e}`));
          break;
        }
        default: r satisfies never;
      }
    }),
  );

  function track(s: Session) {
    sessions.set(s.id, s);
    s.onTitle = () => bus.publish({ type: "session_title", session: s.id });
    s.onEvent((ev) => bus.publish({ type: "session_event", session: s.id, ev }));
    s.onState(() => {
      bus.publish({ type: "session_state", session: s.id });
      if (s.state === "idle" && !s.drainQueue()) void coordinator.deliver(s); // the human's queued prompts go first; approved messages from other sessions wait for a free moment
    });
  }

  const peerAttach: { fn?: (sock: PeerSocket, user: UserInfo) => void } = {};
  const relay = new RelayClient({
    dataDir: store.dataDir,
    name: os.hostname() || "daemon",
    version: `protocol-${PROTOCOL_VERSION}`,
    workspaces: () => store.workspaces.listWorkspaces().map((w) => ({ id: w.id, name: w.name })),
    accountFor: (id) => {
      const u = store.users.getUser(id);
      return u && !u.revoked ? u : undefined;
    },
    attach: (sock, user) => peerAttach.fn?.(sock, user),
    // the link's state is for admins only: it names the service and shows a pairing code
    onStatus: (status) => {
      for (const c of clients) if (isAdminRole(who.get(c)?.role)) send(c, { t: "relay_status", status });
    },
  });
  const app: App = {
    relay, setPeerAttach: (fn) => void (peerAttach.fn = fn),
    port: opts.port, defaultRepo: opts.defaultRepo, store, sessionServices, checksPolicy, review, kept, pushKept, goingOn, team, sessions, clients, who, coordinator, delivery, extHost, bootstrapToken,
    send, scopes, syncPage, broadcast, usersNow, pushUsers: () => broadcast({ t: "users", list: usersNow() }), settingSchema, settingsFor, pushSettings, dropUser,
    pushComments, pushHandoffs, pushContract, pushDelivery, pushRepos, pushWorkspaces, pushTasks, pushRules, pushChecks, pushRecipes, pushLinks, workspaceSetting, listSessions, sessionDirs, previewRelevance: (dirs) => extHost.previewRelevance(dirs),
    registerRepo, workspaces, workspaceFor, workspaceById, repoById, track,
  };

  // Bring back every session that was persisted: they start `suspended` (no agent process yet).
  for (const row of store.sessions.listSessions()) track(Session.restore(row, store, sessionServices));
  // The ones that had an agent running when the daemon stopped come back on their own (workspace setting
  // `sessions.resumeOnStart`), a few at a time and at most `RESUME_MAX`: every one starts an agent process.
  const toResume = [...sessions.values()].filter((s) => s.state === "suspended" && s.wasActiveAtShutdown && !s.reviewOf && workspaceSetting<boolean>(s.workspaceId, "sessions.resumeOnStart") !== false);
  const lastTs = (s: Session) => s.events[s.events.length - 1]?.ts ?? 0;
  toResume.sort((a, b) => lastTs(b) - lastTs(a));
  const due = toResume.slice(0, RESUME_MAX);
  for (const s of due) s.resumeDue = true;
  void (async () => {
    for (const s of due) {
      if (!s.resumeDue) continue; // the daemon is stopping
      s.resumeDue = false;
      await s.resume().catch((e) => console.warn(`could not bring back session ${s.id.slice(0, 8)}: ${e instanceof Error ? e.message : e}`));
    }
  })();
  // beside the sessions that come back, not after them: one whose agent never answers would stop this for good
  const refreshKept = () => void kept.refresh().catch((e) => console.warn(`maalem: ${e instanceof Error ? e.message : e}`));
  refreshKept();
  setInterval(refreshKept, REFRESH_KEPT_MS).unref();
  // Data from before workspaces: group each session / task under a workspace made of its repositories.
  for (const sess of sessions.values()) if (!sess.workspaceId) sess.setWorkspace(workspaceFor(sess.mounts.map((m) => m.repoId)));
  for (const t of store.tasks.listTasks()) if (!t.workspaceId) store.tasks.setTaskWorkspace(t.id, workspaceFor(t.repoIds));
  if (opts.defaultRepo) await registerRepo(opts.defaultRepo).then((r) => workspaceFor([r.id], r.name)).catch((e) => console.warn(`default repo ignored: ${e instanceof Error ? e.message : e}`));
  return app;
}
