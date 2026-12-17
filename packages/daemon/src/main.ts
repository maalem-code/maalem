import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import os from "node:os";
import { readFile, realpath } from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ClientMessage, CORE_SETTINGS, type RepoInfo, type ServerMessage, type UserInfo, validateSetting } from "@maalem/protocol";
import { WebSocketServer, type WebSocket } from "ws";
import { COOKIE, LoginLimiter, Team, can, sessionCookie, tokenOf } from "./auth.js";
import { Coordinator } from "./coordination.js";
import { BUILTIN, DEFAULT_AGENT } from "./builtin.js";
import { ExtensionHost, readConfig } from "./extensions.js";
import { DeliveryService } from "./delivery.js";
import { serveMcp } from "./mcp.js";
import { parseSpecText, summarizeOpenApi } from "./openapi.js";
import { listCheckout, listDirs, readConfined } from "./browse.js";
import { attributePorts, dockerAct, dockerContainers, httpCall, listeningPorts } from "./preview.js";
import { formatReview } from "./review.js";
import { Session } from "./session.js";
import { repoRootOf } from "./git.js";
import { Store, defaultDataDir, repoNameFromPath } from "./store.js";

// Loopback by default: this process can run agents on your machine. Binding elsewhere is an explicit choice, and then
// the tokens travel in clear text unless a TLS-terminating reverse proxy sits in front.
const HOST = process.env.MAALEM_HOST ?? "127.0.0.1";
const LOOPBACK = ["127.0.0.1", "::1", "localhost"].includes(HOST);
const PORT = Number(process.env.PORT ?? 4317);
const DEFAULT_REPO = process.argv.find((a) => a.startsWith("--repo="))?.slice(7) ?? process.env.MAALEM_REPO ?? "";
// MAALEM_UI: where the built UI lives when the daemon is bundled (packaged desktop app)
const UI_DIST = process.env.MAALEM_UI ? path.resolve(process.env.MAALEM_UI) : path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../ui/dist");

const EXTRA_ORIGINS = (process.env.MAALEM_ALLOWED_ORIGINS ?? "").split(",").filter(Boolean);

const store = new Store();
const sessions = new Map<string, Session>();
const clients = new Set<WebSocket>();
/** Who is behind each open page. */
const who = new Map<WebSocket, UserInfo>();
const team = new Team(store, store.dataDir);
const limiter = new LoginLimiter();
const bootstrapToken = team.bootstrap(process.env.MAALEM_OWNER?.trim() || os.userInfo().username || "owner");
const usersNow = (): UserInfo[] => {
  const online = new Set([...who.values()].map((u) => u.id));
  return store.listUsers().map((u) => ({ ...u, online: online.has(u.id) }));
};
const pushUsers = () => broadcast({ t: "users", list: usersNow() });
// Settings: the registry is the core's plus the extensions'; the user layer is the receiver's own.
const settingSchema = () => [...CORE_SETTINGS, ...extHost.settings()];
const settingsFor = (u: UserInfo): ServerMessage => ({ t: "settings", schema: settingSchema(), application: store.settingsOf("application", ""), user: store.settingsOf("user", u.id), workspaces: store.allWorkspaceSettings() });
const pushSettings = (only?: { user?: string }) => {
  for (const [w, u] of who) if (!only?.user || u.id === only.user) send(w, settingsFor(u));
};
/** Close the pages of a user whose token just stopped being valid (not the one that asked, if it is them). */
const dropUser = (id: string, except?: WebSocket) => {
  for (const [w, u] of who) if (u.id === id && w !== except) w.close(4401, "token changed");
};

const send = (ws: WebSocket, msg: ServerMessage) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(msg));
const broadcast = (msg: ServerMessage) => clients.forEach((c) => send(c, msg));
const pushComments = (sid: string) => broadcast({ t: "comments", session: sid, list: store.listComments(sid) });
const pushHandoffs = () => broadcast({ t: "handoffs", list: store.listHandoffs() });
const pushContract = (taskId: string) => broadcast({ t: "contract", taskId, versions: store.contractVersions(taskId) });
const coordinator = new Coordinator({
  store,
  session: (id) => sessions.get(id),
  sessions: () => [...sessions.values()],
  taskTitle: (id) => store.listTasks().find((t) => t.id === id)?.title ?? id,
  baseUrl: `http://127.0.0.1:${PORT}`, // agents are local, whatever interface the UI is served on
  changed: ({ handoffs, contractOf, sessions: sess }) => {
    if (handoffs) pushHandoffs();
    if (contractOf) pushContract(contractOf);
    if (sess) broadcast({ t: "sessions", list: listSessions() });
  },
});
Session.mcpServersFor = (id) => [coordinator.mcpServer(id)];
Session.onQuota = (pools) => broadcast({ t: "quota", pools });
Session.isOwnTool = (params) => coordinator.isOwnTool(params);

const pushDelivery = async (taskId: string, only?: WebSocket) => {
  const items = await delivery.items(taskId).catch(() => []);
  const msg: ServerMessage = { t: "delivery", taskId, items };
  if (only) send(only, msg);
  else broadcast(msg);
};
const delivery = new DeliveryService({
  store,
  session: (id) => sessions.get(id),
  tasks: () => store.listTasks(),
  changed: (taskId) => {
    if (taskId) void pushDelivery(taskId);
  },
});

const pushRepos = () => broadcast({ t: "repos", list: store.listRepos() });
const pushWorkspaces = () => broadcast({ t: "workspaces", list: store.listWorkspaces() });
const pushTasks = () => broadcast({ t: "tasks", list: store.listTasks() });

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
/** Where a session's processes can live: its worktrees and its working folder. */
const sessionDirs = (s: Session) => [...new Set([s.cwd, ...s.mounts.map((m) => m.dir)])];
const listSessions = () => [...sessions.values()].map((s) => s.summary());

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
Session.agentFor = (id) => extHost.provider(id);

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

function track(s: Session) {
  sessions.set(s.id, s);
  s.onEvent((ev) => {
    broadcast({ t: "event", session: s.id, ev });
    if (ev.kind === "fs_write" || ev.kind === "turn_end") scheduleDiff(s);
    if (ev.kind === "update") {
      const u = ev.data as { sessionUpdate?: string; status?: string };
      if (u.sessionUpdate === "tool_call_update" && u.status === "completed") scheduleDiff(s, 800);
    }
  });
  s.onState(() => {
    broadcast({ t: "sessions", list: listSessions() });
    if (s.state === "idle") void coordinator.deliver(s); // approved messages from other sessions wait for a free moment
  });
}

// Bring back every session that was persisted: they start `suspended` (no agent process yet).
for (const row of store.listSessions()) track(Session.restore(row, store));
// Data from before workspaces: group each session / task under a workspace made of its repositories.
for (const sess of sessions.values()) if (!sess.workspaceId) sess.setWorkspace(workspaceFor(sess.mounts.map((m) => m.repoId)));
for (const t of store.listTasks()) if (!t.workspaceId) store.setTaskWorkspace(t.id, workspaceFor(t.repoIds));
if (DEFAULT_REPO) await registerRepo(DEFAULT_REPO).then((r) => workspaceFor([r.id], r.name)).catch((e) => console.warn(`default repo ignored: ${e instanceof Error ? e.message : e}`));

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".map": "application/json",
};

async function serveStatic(urlPath: string, res: http.ServerResponse) {
  const rel = decodeURIComponent(urlPath.split("?")[0] ?? "/");
  let file = path.join(UI_DIST, rel === "/" ? "index.html" : rel);
  if (file !== UI_DIST && !file.startsWith(UI_DIST + path.sep)) return void res.writeHead(403).end("forbidden");
  let body: Buffer;
  try {
    body = await readFile(file);
  } catch {
    // SPA fallback (client-side routes) — but not for missing assets
    if (path.extname(rel)) return void res.writeHead(404).end("not found");
    file = path.join(UI_DIST, "index.html");
    try {
      body = await readFile(file);
    } catch {
      return void res.writeHead(503, { "content-type": "text/plain" }).end("UI not built. Run: bun run build:ui");
    }
  }
  res.writeHead(200, { "content-type": MIME[path.extname(file)] ?? "application/octet-stream" }).end(body);
}

const json = (res: http.ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) =>
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", ...headers }).end(JSON.stringify(body));
const sameOrigin = (req: http.IncomingMessage) => {
  const origin = req.headers.origin;
  if (!origin) return true; // not a browser page (curl, scripts)
  if (EXTRA_ORIGINS.includes(origin)) return true;
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
};
const isHttps = (req: http.IncomingMessage) => req.headers["x-forwarded-proto"] === "https";
function readBody(req: http.IncomingMessage, max = 4096): Promise<string> {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (c) => {
      body += c;
      if (body.length > max) (reject(new Error("body too large")), req.destroy());
    });
    req.on("end", () => resolve(body));
    req.on("error", reject);
  });
}
const authed = (req: http.IncomingMessage): UserInfo | undefined => {
  const t = tokenOf(req);
  return t ? store.userByToken(t) : undefined;
};

async function serveApi(req: http.IncomingMessage, res: http.ServerResponse) {
  const url = (req.url ?? "").split("?")[0];
  if (url === "/api/login" && req.method === "POST") {
    if (!sameOrigin(req)) return json(res, 403, { error: "bad origin" });
    const addr = req.socket.remoteAddress ?? "?";
    if (limiter.blocked(addr)) return json(res, 429, { error: "too many attempts, try again in a few minutes" });
    let token = "";
    try {
      token = String((JSON.parse(await readBody(req)) as { token?: unknown }).token ?? "").trim();
    } catch {
      return json(res, 400, { error: "invalid request" });
    }
    const user = token ? store.userByToken(token) : undefined;
    if (!user) {
      limiter.fail(addr);
      return json(res, 401, { error: "invalid token" });
    }
    return json(res, 200, { user }, { "set-cookie": sessionCookie(token, isHttps(req)) });
  }
  if (url === "/api/logout" && req.method === "POST") {
    if (!sameOrigin(req)) return json(res, 403, { error: "bad origin" });
    return json(res, 200, { ok: true }, { "set-cookie": sessionCookie(null, isHttps(req)) });
  }
  const user = authed(req);
  if (!user) return json(res, 401, { error: "authentication required" });
  if (url === "/api/me") return json(res, 200, { user });
  if (url === "/api/config") return json(res, 200, { defaultRepo: DEFAULT_REPO });
  // read by the desktop shell (update checks); same data as the `settings` message, application layer only
  if (url === "/api/settings/application") return json(res, 200, { schema: settingSchema().filter((d) => d.scopes.includes("application")), values: store.settingsOf("application", "") });
  const ext = /^\/api\/ext\/([a-z0-9-]+)\/(assets\/.+|[A-Za-z0-9_-]+)$/.exec(url ?? "");
  if (ext && req.method === "GET") {
    const [, id, rest] = ext;
    if (rest!.startsWith("assets/")) {
      // the UI module (and files) of an external extension
      const file = await extHost.asset(id!, decodeURIComponent(rest!.slice(7)));
      if (!file) return json(res, 404, { error: "not found" });
      const type = file.endsWith(".js") || file.endsWith(".mjs") ? "text/javascript" : file.endsWith(".css") ? "text/css" : "application/octet-stream";
      res.writeHead(200, { "content-type": type, "cache-control": "no-store" }).end(await readFile(file));
      return;
    }
    const handler = extHost.route(id!, rest!);
    if (!handler) return json(res, 404, { error: "not found" });
    await handler(req, res, user);
    return;
  }
  return json(res, 404, { error: "not found" });
}

const server = http.createServer(async (req, res) => {
  try {
    if (req.url?.startsWith("/mcp/")) {
      await serveMcp(req, res, coordinator);
    } else if (req.url?.startsWith("/api/")) {
      await serveApi(req, res);
    } else {
      await serveStatic(req.url ?? "/", res);
    }
  } catch (e) {
    res.writeHead(500).end(String(e));
  }
});

const upgraded = new WeakMap<http.IncomingMessage, UserInfo>();
const wss = new WebSocketServer({
  server,
  path: "/ws",
  // Same-origin pages only (no cross-site WebSocket hijacking), and a valid token (cookie or Bearer header) in all cases.
  verifyClient: ({ req }: { origin: string; req: http.IncomingMessage }, done: (ok: boolean, code?: number, msg?: string) => void) => {
    if (!sameOrigin(req)) return done(false, 403, "bad origin");
    const user = authed(req);
    if (!user) return done(false, 401, "authentication required");
    upgraded.set(req, user);
    done(true);
  },
});

wss.on("connection", (ws, req) => {
  const me0 = upgraded.get(req)!;
  clients.add(ws);
  who.set(ws, me0);
  store.touchUser(me0.id);
  ws.on("close", () => {
    clients.delete(ws);
    who.delete(ws);
    pushUsers();
  });
  send(ws, { t: "me", user: me0 });
  pushUsers();
  send(ws, { t: "repos", list: store.listRepos() });
  send(ws, { t: "workspaces", list: store.listWorkspaces() });
  send(ws, { t: "tasks", list: store.listTasks() });
  send(ws, { t: "handoffs", list: store.listHandoffs() });
  for (const t of store.listTasks()) send(ws, { t: "contract", taskId: t.id, versions: store.contractVersions(t.id) });
  send(ws, { t: "sessions", list: listSessions() });
  send(ws, settingsFor(me0));
  void extHost.agents().then((agents) => send(ws, { t: "extensions", list: extHost.summaries(), agents }));

  ws.on("message", async (raw) => {
    let json: unknown;
    try {
      json = JSON.parse(String(raw));
    } catch {
      return send(ws, { t: "error", message: "invalid JSON" });
    }
    const parsed = ClientMessage.safeParse(json);
    if (!parsed.success) return send(ws, { t: "error", message: `invalid message: ${parsed.error.issues[0]?.message}` });
    const m = parsed.data;
    // Re-read the account on every message: a role change or a revocation applies at once.
    const me = store.getUser(who.get(ws)?.id ?? "");
    if (!me || me.revoked) return void ws.close(4401, "revoked");
    who.set(ws, me);
    const fail = (err: unknown) => send(ws, { t: "error", message: String(err instanceof Error ? err.message : err) });
    const s = "session" in m ? sessions.get(m.session) : undefined;
    if ("session" in m && !s) return send(ws, { t: "error", message: `unknown session ${m.session}` });

    try {
      switch (m.t) {
        case "hello": {
          // Reconnect with cursors: replay only what the client has not seen yet.
          for (const sess of sessions.values()) {
            const after = m.cursors[sess.id] ?? 0;
            for (const ev of sess.events) if (ev.seq > after) send(ws, { t: "event", session: sess.id, ev, replay: true });
            send(ws, { t: "comments", session: sess.id, list: store.listComments(sess.id) });
          }
          break;
        }
        case "dir_list":
          if (!can.manageRepos(me)) throw new Error("only an admin can browse folders to register repositories");
          send(ws, { t: "dir_list", ...(await listDirs(m.path)) });
          break;
        case "repo_files": {
          const r = repoById(m.repo);
          send(ws, { t: "repo_files", repo: r.id, ...(await listCheckout(r.path)) });
          break;
        }
        case "repo_file": {
          const r = repoById(m.repo);
          send(ws, { t: "repo_file", repo: r.id, path: m.path, ...(await readConfined(r.path, m.path)) });
          break;
        }
        case "preview_scan": {
          const dirs = sessionDirs(s!);
          const [ports, docker] = await Promise.all([listeningPorts(), dockerContainers(dirs)]);
          send(ws, { t: "preview", session: s!.id, ...attributePorts(ports, dirs, [PORT]), docker });
          break;
        }
        case "docker_logs":
          send(ws, { t: "container_logs", session: s!.id, container: m.container, text: await dockerAct(m.container, "logs", sessionDirs(s!)) });
          break;
        case "docker_action": {
          await dockerAct(m.container, m.action, sessionDirs(s!));
          const dirs = sessionDirs(s!);
          send(ws, { t: "preview", session: s!.id, ...attributePorts(await listeningPorts(), dirs, [PORT]), docker: await dockerContainers(dirs) });
          break;
        }
        case "setting_set": {
          const def = settingSchema().find((d) => d.key === m.key);
          if (!def) throw new Error(`unknown setting ${m.key}`);
          if (!def.scopes.includes(m.scope)) throw new Error(`${m.key} cannot be set at the ${m.scope} scope`);
          if (m.scope !== "user" && !can.manageRepos(me)) throw new Error("only an admin can change application and workspace settings");
          let owner = "";
          if (m.scope === "user") owner = me.id;
          if (m.scope === "workspace") {
            owner = workspaceById(m.workspaceId ?? "").id;
          }
          store.setSetting(m.scope, owner, m.key, m.value === null ? null : validateSetting(def, m.value));
          pushSettings(m.scope === "user" ? { user: me.id } : undefined);
          break;
        }
        case "ext":
          await extHost.handle(m.ext, m.type, m.data, { user: me, reply: (type, data) => send(ws, { t: "ext", ext: m.ext, type, data }) });
          break;
        case "api_load": {
          let text: string;
          if (/^https?:\/\//i.test(m.source)) {
            const r = await httpCall({ method: "GET", url: m.source, headers: [{ name: "accept", value: "application/json, application/yaml, */*" }] }, [PORT]);
            if (r.status >= 400 || r.binary) throw new Error(`could not read the document: HTTP ${r.status}`);
            text = r.body;
          } else {
            const f = await s!.readWorktreeFile(m.source);
            if (f.binary || f.truncated) throw new Error("not a readable OpenAPI document");
            text = f.content;
          }
          send(ws, { t: "api_spec", session: s!.id, source: m.source, spec: summarizeOpenApi(parseSpecText(text)) });
          break;
        }
        case "api_request":
          try {
            const result = await httpCall({ method: m.method, url: m.url, headers: m.headers, ...(m.body !== undefined ? { body: m.body } : {}) }, [PORT]);
            send(ws, { t: "api_response", session: s!.id, id: m.id, result });
          } catch (e) {
            send(ws, { t: "api_response", session: s!.id, id: m.id, error: e instanceof Error ? e.message : String(e) });
          }
          break;
        case "user_create": {
          const { user, token } = team.create(me, m);
          pushUsers();
          send(ws, { t: "user_token", userId: user.id, name: user.name, token });
          break;
        }
        case "user_update":
          team.update(me, m.id, { name: m.name, email: m.email, role: m.role });
          pushUsers();
          for (const [w, u] of who) if (u.id === m.id) send(w, { t: "me", user: store.getUser(m.id)! });
          break;
        case "user_rotate": {
          const token = team.rotate(me, m.id);
          dropUser(m.id, m.id === me.id ? ws : undefined);
          send(ws, { t: "user_token", userId: m.id, name: store.getUser(m.id)!.name, token });
          break;
        }
        case "user_revoke":
          team.revoke(me, m.id);
          dropUser(m.id);
          pushUsers();
          break;
        case "create": {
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
          } else if (DEFAULT_REPO) {
            repos = [await registerRepo(DEFAULT_REPO)];
          } else {
            throw new Error(workspace ? "this workspace has no repository yet: add one first" : "choose a workspace and at least one repository");
          }
          if (new Set(repos.map((r) => r.id)).size !== repos.length) throw new Error("a repository can only be mounted once per session");
          if (workspace && repos.some((r) => !workspace.repoIds.includes(r.id))) throw new Error("a repository of the session is not in the workspace");
          const agent = m.agent ?? DEFAULT_AGENT;
          const provider = extHost.provider(agent);
          if (!provider) throw new Error(`unknown agent "${agent}" (is its extension enabled?)`);
          const av = await provider.availability?.();
          if (av && !av.ok) throw new Error(`${provider.label} is not available: ${av.reason}`);
          const sess = await Session.create(repos, store, task?.id, me.id, workspace?.id ?? workspaceFor(repos.map((r) => r.id)), agent);
          track(sess);
          broadcast({ t: "sessions", list: listSessions() });
          for (const ev of sess.events) broadcast({ t: "event", session: sess.id, ev, replay: true });
          if (m.prompt && sess.state === "idle") sess.prompt(m.prompt, undefined, me.id).catch(fail);
          break;
        }
        case "prompt":
          s!.prompt(m.text, undefined, me.id).catch(fail);
          break;
        case "permission":
          s!.resolvePermission(m.id, m.optionId ?? null);
          break;
        case "cancel":
          await s!.cancel();
          break;
        case "resume":
          s!.resume().catch(fail);
          break;
        case "diff":
          send(ws, { t: "diff", session: s!.id, parts: await s!.diff() });
          break;
        case "files":
          send(ws, { t: "files", session: s!.id, ...(await s!.listFiles()) });
          break;
        case "file":
          send(ws, { t: "file", session: s!.id, path: m.path, ...(await s!.readWorktreeFile(m.path)) });
          break;
        case "repo_add":
          if (!can.manageRepos(me)) throw new Error("only an admin can register repositories");
          await registerRepo(m.path);
          pushRepos();
          break;
        case "repo_remove":
          if (!can.manageRepos(me)) throw new Error("only an admin can remove repositories");
          try {
            store.deleteRepo(m.id);
          } catch {
            throw new Error("this repository is used by a session: remove the session first");
          }
          pushRepos();
          pushTasks();
          break;
        case "workspace_create": {
          if (!can.manageRepos(me)) throw new Error("only an admin can create workspaces");
          if (store.listWorkspaces().some((w) => w.name === m.name)) throw new Error(`a workspace named "${m.name}" already exists`);
          store.insertWorkspace({ id: randomUUID().slice(0, 8), name: m.name, createdAt: Date.now() });
          pushWorkspaces();
          break;
        }
        case "workspace_rename": {
          if (!can.manageRepos(me)) throw new Error("only an admin can rename workspaces");
          workspaceById(m.id);
          if (store.listWorkspaces().some((w) => w.name === m.name && w.id !== m.id)) throw new Error(`a workspace named "${m.name}" already exists`);
          store.renameWorkspace(m.id, m.name);
          pushWorkspaces();
          break;
        }
        case "workspace_delete": {
          if (!can.manageRepos(me)) throw new Error("only an admin can delete workspaces");
          workspaceById(m.id);
          if ([...sessions.values()].some((x) => x.workspaceId === m.id) || store.listTasks().some((t) => t.workspaceId === m.id))
            throw new Error("this workspace still has sessions or tasks: remove them first");
          store.deleteWorkspace(m.id);
          pushWorkspaces();
          break;
        }
        case "workspace_add_repo": {
          if (!can.manageRepos(me)) throw new Error("only an admin can change a workspace's repositories");
          workspaceById(m.id);
          const repo = m.path ? await registerRepo(m.path) : store.listRepos().find((r) => r.id === m.repoId);
          if (!repo) throw new Error("give a repository id or a folder path");
          store.addWorkspaceRepo(m.id, repo.id);
          pushWorkspaces();
          break;
        }
        case "workspace_remove_repo": {
          if (!can.manageRepos(me)) throw new Error("only an admin can change a workspace's repositories");
          workspaceById(m.id);
          if ([...sessions.values()].some((x) => x.workspaceId === m.id && x.mounts.some((mt) => mt.repoId === m.repoId)))
            throw new Error("a session of this workspace uses this repository: remove the session first");
          store.removeWorkspaceRepo(m.id, m.repoId);
          pushWorkspaces();
          break;
        }
        case "task_create": {
          const workspace = m.workspaceId ? workspaceById(m.workspaceId) : undefined;
          const known = new Set((workspace ? workspace.repoIds : store.listRepos().map((r) => r.id)));
          if (m.repoIds.some((id) => !known.has(id))) throw new Error(workspace ? "a repository of the task is not in the workspace" : "unknown repository in task scope");
          store.insertTask({ id: randomUUID().slice(0, 8), title: m.title, description: m.description ?? "", status: "open", repoIds: m.repoIds, createdAt: Date.now(), workspaceId: workspace?.id ?? workspaceFor(m.repoIds) });
          pushTasks();
          break;
        }
        case "task_update": {
          if (!store.listTasks().some((t) => t.id === m.id)) throw new Error(`unknown task ${m.id}`);
          const known = new Set(store.listRepos().map((r) => r.id));
          if (m.repoIds?.some((id) => !known.has(id))) throw new Error("unknown repository in task scope");
          store.updateTask(m.id, { title: m.title, description: m.description, status: m.status, repoIds: m.repoIds });
          pushTasks();
          break;
        }
        case "task_delete":
          store.deleteTask(m.id);
          for (const sess of sessions.values()) if (sess.taskId === m.id) sess.setTask(undefined);
          pushTasks();
          pushHandoffs();
          broadcast({ t: "sessions", list: listSessions() });
          break;
        case "handoff_decide":
          coordinator.decide(m.id, m.decision, m.text, m.reason, me.id);
          break;
        case "contract_save": {
          if (!store.listTasks().some((t) => t.id === m.taskId)) throw new Error(`unknown task ${m.taskId}`);
          if (store.contractVersions(m.taskId).at(-1)?.content === m.content) throw new Error("the contract did not change");
          coordinator.saveContract(m.taskId, m.content, m.summary ?? "", m.notify, me.id);
          break;
        }
        case "task_order":
          if (!store.listTasks().some((t) => t.id === m.taskId)) throw new Error(`unknown task ${m.taskId}`);
          store.setTaskOrder(m.taskId, m.order);
          await pushDelivery(m.taskId);
          break;
        case "delivery_inspect":
          if (!store.listTasks().some((t) => t.id === m.taskId)) throw new Error(`unknown task ${m.taskId}`);
          await pushDelivery(m.taskId, ws);
          break;
        case "delivery_commit":
          await delivery.commit(m.session, m.mount, m.message, { name: me.name, ...(me.email ? { email: me.email } : {}) });
          break;
        case "delivery_push":
          await delivery.push(m.session, m.mount, m.remote);
          break;
        case "delivery_pr":
          await delivery.pullRequest(m.session, m.mount, m.title, m.body, m.ignoreOrder);
          break;
        case "delivery_merge":
          await delivery.merge(m.session, m.mount, m.message, m.ignoreOrder, { name: me.name, ...(me.email ? { email: me.email } : {}) });
          break;
        case "session_config": {
          // Maalem is about control: only an admin may switch the agent to a mode that stops asking or decides for itself.
          if (m.configId === "mode" && (m.value === "bypassPermissions" || m.value === "auto") && !can.manageRepos(me))
            throw new Error("only an admin can let the agent act without asking");
          await s!.setConfigOption(m.configId, m.value);
          broadcast({ t: "sessions", list: listSessions() });
          break;
        }
        case "quota_status":
          send(ws, { t: "quota", pools: await s!.quotaStatus() });
          break;
        case "session_task":
          if (m.taskId && !store.listTasks().some((t) => t.id === m.taskId)) throw new Error(`unknown task ${m.taskId}`);
          s!.setTask(m.taskId ?? undefined);
          broadcast({ t: "sessions", list: listSessions() });
          if (m.taskId) void pushDelivery(m.taskId);
          break;
        case "comment_add":
          store.insertComment({
            id: randomUUID(), session: s!.id, path: m.path, side: m.side, line: m.line, lineText: m.lineText,
            text: m.text, status: "open", createdAt: Date.now(), author: me.id,
          });
          pushComments(s!.id);
          break;
        case "comment_delete": {
          const c = store.listComments(s!.id).find((x) => x.id === m.id);
          if (c && !can.deleteComment(me, c.author)) throw new Error("only the author of a comment (or an admin) can delete it");
          store.deleteComment(s!.id, m.id);
          pushComments(s!.id);
          break;
        }
        case "comment_status":
          store.setCommentStatus(s!.id, [m.id], m.status);
          pushComments(s!.id);
          break;
        case "review_send": {
          const open = store.listComments(s!.id).filter((c) => c.status === "open");
          if (!open.length && !m.general?.trim()) throw new Error("no open review comment to send");
          if (s!.state === "working" || s!.state === "waiting-approval") throw new Error("the agent is busy: send the review when the turn ends");
          const ids = open.map((c) => c.id);
          // Comments only become "sent" once the agent really accepted the prompt.
          s!
            .prompt(formatReview(open, m.general), () => {
              store.setCommentStatus(s!.id, ids, "sent");
              pushComments(s!.id);
            }, me.id)
            .catch(fail);
          break;
        }
        case "close":
          if (m.remove && !can.removeSession(me, s!.createdBy)) throw new Error("only the person who started a session (or an admin) can remove it");
          await s!.close(Boolean(m.remove));
          if (m.remove) {
            sessions.delete(s!.id);
            coordinator.forget(s!.id);
            pushHandoffs();
          }
          broadcast({ t: "sessions", list: listSessions() });
          break;
      }
    } catch (err) {
      fail(err);
    }
  });
});

server.listen(PORT, HOST, () => {
  if (!LOOPBACK) console.warn(`WARNING: listening on ${HOST}, not loopback. Tokens travel in clear text unless this sits behind an HTTPS reverse proxy (set X-Forwarded-Proto).`);
  if (bootstrapToken) {
    console.log(`first start: created the admin "${store.listUsers()[0]?.name}". Open this link once to sign in:\n  http://127.0.0.1:${PORT}/#token=${bootstrapToken}\n(the token is also in ${path.join(store.dataDir, "owner.token")}, readable by you only)`);
  }
  console.log(`maalem daemon  http://${HOST}:${PORT}  data: ${defaultDataDir()}  restored sessions: ${sessions.size}${DEFAULT_REPO ? `  default repo: ${DEFAULT_REPO}` : ""}`);
});

// Stop agents but keep sessions: they come back `suspended` and can be resumed after a restart.
async function shutdown() {
  await Promise.allSettled([...sessions.values()].map((s) => s.suspend()));
  store.close();
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
