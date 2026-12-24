import { readFile } from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { createInterface } from "node:readline";
import { ClientMessage, isAdminRole, PROTOCOL_VERSION, errorCode, type UserInfo } from "@maalem/protocol";
import { WebSocketServer, type WebSocket } from "ws";
import { LoginLimiter, sessionCookie, tokenOf } from "./auth.js";
import { createApp } from "./app.js";
import { NEWER_DATA_EXIT, NewerDataError } from "./store/migrations.js";
import { handlers, type Call } from "./handlers/index.js";
import { json, readBody, sameOrigin as sameOriginOf, serveStatic as serveStaticIn } from "./http-utils.js";
import { serveMcp } from "./mcp.js";
import { UI_DIST } from "./ui-files.js";
import { defaultDataDir } from "./store.js";

// Loopback by default: this process can run agents on your machine. Binding elsewhere is an explicit choice, and then
// the tokens travel in clear text unless a TLS-terminating reverse proxy sits in front.
const HOST = process.env.MAALEM_HOST ?? "127.0.0.1";
const LOOPBACK = ["127.0.0.1", "::1", "localhost"].includes(HOST);
const PORT = Number(process.env.PORT ?? 4317);
const DEFAULT_REPO = process.argv.find((a) => a.startsWith("--repo="))?.slice(7) ?? process.env.MAALEM_REPO ?? "";
// MAALEM_UI: where the built UI lives when the daemon is bundled (packaged desktop app)
const EXTRA_ORIGINS = (process.env.MAALEM_ALLOWED_ORIGINS ?? "").split(",").filter(Boolean);

// State and the operations on it live in app.ts; what each message does lives in handlers/; this file is the network.
const app = await createApp({ port: PORT, defaultRepo: DEFAULT_REPO }).catch((e) => {
  if (!(e instanceof NewerDataError)) throw e;
  console.error(`maalem: ${e.message}`);
  process.exit(NEWER_DATA_EXIT);
});
const { store, clients, who, extHost, send } = app;
const limiter = new LoginLimiter();
const settingSchema = app.settingSchema;
const sameOrigin = (req: http.IncomingMessage) => sameOriginOf(req, EXTRA_ORIGINS);
const serveStatic = (urlPath: string, res: http.ServerResponse) => serveStaticIn(UI_DIST, urlPath, res);
const isHttps = (req: http.IncomingMessage) => req.headers["x-forwarded-proto"] === "https";
const authed = (req: http.IncomingMessage): UserInfo | undefined => {
  const t = tokenOf(req, PORT);
  return t ? store.users.userByToken(t) : undefined;
};

async function serveApi(req: http.IncomingMessage, res: http.ServerResponse) {
  const url = (req.url ?? "").split("?")[0];
  // public: which UI build is on disk (the main script of index.html), so open pages can reload when it changes;
  // `app` is the version of the desktop app that started this daemon, empty otherwise
  if (url === "/api/version") {
    const html = await readFile(path.join(UI_DIST, "index.html"), "utf8").catch(() => "");
    return json(res, 200, { ui: /<script[^>]*type="module"[^>]*src="([^"]+)"/.exec(html)?.[1] ?? "", protocol: PROTOCOL_VERSION, app: process.env.MAALEM_VERSION ?? "" }, { "cache-control": "no-store" });
  }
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
    const user = token ? store.users.userByToken(token) : undefined;
    if (!user) {
      limiter.fail(addr);
      return json(res, 401, { error: "invalid token" });
    }
    return json(res, 200, { user }, { "set-cookie": sessionCookie(token, isHttps(req), PORT) });
  }
  if (url === "/api/logout" && req.method === "POST") {
    if (!sameOrigin(req)) return json(res, 403, { error: "bad origin" });
    return json(res, 200, { ok: true }, { "set-cookie": sessionCookie(null, isHttps(req), PORT) });
  }
  const user = authed(req);
  if (!user) return json(res, 401, { error: "authentication required" });
  if (url === "/api/me") return json(res, 200, { user });
  if (url === "/api/config") return json(res, 200, { defaultRepo: DEFAULT_REPO });
  // read by the desktop shell (update checks); same data as the `settings` message, application layer only
  if (url === "/api/settings/application") return json(res, 200, { schema: settingSchema().filter((d) => d.scopes.includes("application")), values: store.settings.settingsOf("application", "") });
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
      await serveMcp(req, res, app.coordinator);
    } else if (req.url?.startsWith("/api/")) {
      await serveApi(req, res);
    } else {
      await serveStatic(req.url ?? "/", res);
    }
  } catch (e) {
    console.error(`maalem: ${req.method} ${req.url?.split("?")[0]} failed:`, e);
    if (!res.headersSent) res.writeHead(500, { "content-type": "text/plain" });
    res.end("internal error");
  }
});
server.on("error", (e: NodeJS.ErrnoException) => {
  console.error(e.code === "EADDRINUSE" ? `maalem: port ${PORT} is already in use (is another daemon running? set PORT=...)` : `maalem: server error: ${e.message}`);
  process.exit(1);
});

const upgraded = new WeakMap<http.IncomingMessage, UserInfo>();
const wss = new WebSocketServer({
  server,
  path: "/ws",
  maxPayload: 8 * 1024 * 1024, // the biggest legitimate message is a prompt or a pasted API body
  // Same-origin pages only (no cross-site WebSocket hijacking), and a valid token (cookie or Bearer header) in all cases.
  verifyClient: ({ req }: { origin: string; req: http.IncomingMessage }, done: (ok: boolean, code?: number, msg?: string) => void) => {
    if (!sameOrigin(req)) return done(false, 403, "bad origin");
    const user = authed(req);
    if (!user) return done(false, 401, "authentication required");
    upgraded.set(req, user);
    done(true);
  },
});

/**
 * Serves one page over a socket, acting as `me0`: a WebSocket of this daemon's own address, or a page that arrived through the hosted
 * service (then `ws` is a `PeerSocket`, which has the same surface as far as this code goes).
 */
function attachSocket(ws: WebSocket, me0: UserInfo) {
  clients.add(ws);
  who.set(ws, me0);
  store.users.touchUser(me0.id);
  // without a listener, an error on one socket (oversized frame, reset) would take the whole daemon down
  ws.on("error", (e) => console.warn(`maalem: websocket error: ${e.message}`));
  ws.on("close", () => {
    clients.delete(ws);
    app.scopes.delete(ws);
    who.delete(ws);
    app.pushUsers();
  });
  send(ws, { t: "me", user: me0 });
  app.pushUsers();
  send(ws, { t: "repos", list: store.workspaces.listRepos() });
  send(ws, { t: "workspaces", list: store.workspaces.listWorkspaces() });
  // sessions, tasks, handoffs and contracts follow once the page says which workspace it opened (`hello`)
  send(ws, app.settingsFor(me0));
  if (isAdminRole(me0.role)) send(ws, { t: "relay_status", status: app.relay.status });
  void extHost.agents().then((agents) => send(ws, { t: "extensions", list: extHost.summaries(), agents }));

  ws.on("message", async (raw) => {
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(String(raw));
    } catch {
      return send(ws, { t: "error", message: "invalid JSON", code: "invalid" });
    }
    const parsed = ClientMessage.safeParse(parsedJson);
    if (!parsed.success) return send(ws, { t: "error", message: `invalid message: ${parsed.error.issues[0]?.message}`, code: "invalid" });
    const m = parsed.data;
    // Re-read the account on every message: a role change or a revocation applies at once.
    const me = store.users.getUser(who.get(ws)?.id ?? "");
    if (!me || me.revoked) return void ws.close(4401, "revoked");
    who.set(ws, me);
    const fail = (err: unknown) => send(ws, { t: "error", message: String(err instanceof Error ? err.message : err), ...(errorCode(err) ? { code: errorCode(err)! } : {}) });
    const s = "session" in m ? app.sessions.get(m.session) : undefined;
    if ("session" in m && !s) return send(ws, { t: "error", message: `unknown session ${m.session}`, code: "not_found" });
    try {
      const call: Call = { app, ws, me, s: s!, fail, reply: (msg) => send(ws, msg) };
      await (handlers[m.t] as (m: unknown, c: Call) => unknown)(m, call);
    } catch (err) {
      fail(err);
    }
  });
}


wss.on("connection", (ws, req) => attachSocket(ws, upgraded.get(req)!));
// pages that arrive through the hosted service are served the same way, as the account that paired this daemon
app.setPeerAttach((sock, user) => attachSocket(sock as unknown as WebSocket, user));

app.relay.start();
server.listen(PORT, HOST, () => {
  if (!LOOPBACK) console.warn(`WARNING: listening on ${HOST}, not loopback. Tokens travel in clear text unless this sits behind an HTTPS reverse proxy (set X-Forwarded-Proto).`);
  if (app.bootstrapToken) {
    console.log(`first start: created the admin "${store.users.listUsers()[0]?.name}". Open this link once to sign in:\n  http://127.0.0.1:${PORT}/#token=${app.bootstrapToken}\n(the token is also in ${path.join(store.dataDir, "owner.token")}, readable by you only)`);
  }
  console.log(`maalem daemon  http://${HOST}:${PORT}  data: ${defaultDataDir()}  restored sessions: ${app.sessions.size}${DEFAULT_REPO ? `  default repo: ${DEFAULT_REPO}` : ""}`);
});

// Stop agents but keep sessions: they come back `suspended` and can be resumed after a restart.
let stopping = false;
async function shutdown() {
  if (stopping) return;
  stopping = true;
  // an agent that does not answer must not keep the daemon alive forever
  const force = setTimeout(() => process.exit(1), 15_000);
  force.unref();
  await Promise.allSettled([...app.sessions.values()].map((s) => s.suspend()));
  await app.relay.disconnect(false);
  await extHost.dispose();
  store.close();
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
// The desktop app stops its daemon this way (packages/desktop/src/daemon-process.ts): Windows has no signal a process can handle.
// Only the line counts: when the app crashes, its end of the pipe closes and the sessions go on.
if (process.argv.includes("--stdin-control")) {
  createInterface({ input: process.stdin }).on("line", (line) => {
    if (line.trim() === "shutdown") void shutdown();
  });
}
// One misbehaving agent or extension must not take every session down: log it and keep serving.
process.on("unhandledRejection", (e) => console.error("maalem: unhandled rejection:", e));
process.on("uncaughtException", (e) => console.error("maalem: uncaught exception:", e));
