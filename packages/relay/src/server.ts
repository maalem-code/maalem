import { appToRelay, daemonToRelay, pairPoll, pairStart, type RelayToApp, type RelayToDaemon } from "@maalem/protocol";
import { randomBytes } from "node:crypto";
import { PROTOCOL_VERSION } from "@maalem/protocol";
import type { RelayConfig } from "./config.js";
import { parseCookies, safeEqual, sha256, sign, verify } from "./crypto.js";
import type { GithubOAuth } from "./github.js";
import { Hub, type Conn } from "./hub.js";
import { iceFor } from "./turn.js";
import { GITHUB_MARK, page } from "./pages.js";
import { previewOrigin } from "./preview.js";
import { UiFiles } from "./ui.js";
import { Pairing } from "./pairing.js";
import type { RelayStore, UserDoc } from "./store.js";

const SESSION_DAYS = 30;

interface WsData {
  kind: "daemon" | "app";
  daemonId?: string;
  appId?: string;
  user?: UserDoc;
  conn?: Conn<never>;
}

/** A per-key counter over a window: enough to slow down guessing of pairing codes. */
function limiter(max: number, windowMs: number, now: () => number) {
  const hits = new Map<string, number[]>();
  return (key: string): boolean => {
    const t = now();
    const recent = (hits.get(key) ?? []).filter((x) => t - x < windowMs);
    recent.push(t);
    hits.set(key, recent);
    if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((x) => t - x < windowMs)) hits.delete(k);
    return recent.length <= max;
  };
}

export interface RelayServer {
  port: number;
  hub: Hub;
  stop(): void;
}

/** The service: the website's routes, the JSON API for pages and daemons, and the two WebSockets. */
export function startRelayServer(o: { config: RelayConfig; store: RelayStore; github: GithubOAuth; now?: () => number }): RelayServer {
  const { config, store, github } = o;
  const now = o.now ?? Date.now;
  const hub = new Hub(store, (who) => iceFor(config.ice, config.turn, who, now()), now);
  const pairing = new Pairing(store, config.publicUrl, now);
  const secure = config.publicUrl.startsWith("https://");
  // `__Host-`: a sibling host (the preview one, where agents' code runs) cannot plant a cookie that reaches this one
  const SESSION_COOKIE = `${secure ? "__Host-" : ""}maalem_relay`;
  const STATE_COOKIE = `${SESSION_COOKIE}_state`;
  const previewHost = config.previewUrl ? new URL(config.previewUrl).host : undefined;
  const tooMany = limiter(30, 60_000, now);
  const redirectUri = `${config.publicUrl}/auth/github/callback`;
  const ui = config.uiDir ? new UiFiles(config.uiDir) : undefined;

  const cookie = (name: string, value: string, maxAgeS: number) => `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeS}${secure ? "; Secure" : ""}`;
  const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => Response.json(body, { status, headers: { "cache-control": "no-store", ...headers } });
  const redirect = (to: string, ...setCookies: string[]) => {
    const h = new Headers({ location: to });
    for (const c of setCookies) h.append("set-cookie", c);
    return new Response(null, { status: 302, headers: h });
  };
  /** Only paths of this site: never an address that sends the person elsewhere after sign-in. */
  const safeReturn = (r: string | null | undefined) => (r && /^\/(?![/\\])/.test(r) ? r : "/");

  async function userOf(req: Request): Promise<UserDoc | undefined> {
    const id = verify(parseCookies(req.headers.get("cookie"))[SESSION_COOKIE], config.sessionSecret, now());
    return id ? store.user(id) : undefined;
  }
  async function daemonOf(req: Request) {
    const m = /^Bearer (mld_[\w-]+)$/.exec(req.headers.get("authorization") ?? "");
    return m ? store.daemonByTokenHash(sha256(m[1]!)) : undefined;
  }
  const clientIp = (req: Request, ip?: string) => (secure ? (req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? ip) : ip) ?? "?";

  const server = Bun.serve<WsData>({
    port: config.port,
    async fetch(req, srv) {
      const url = new URL(req.url);
      const p = url.pathname;
      try {
        // the preview host has its own few files and none of the service's routes
        if (previewHost && (req.headers.get("host") ?? url.host) === previewHost) return await previewOrigin(p, new URL(config.publicUrl).origin);
        // --- sign-in -----------------------------------------------------------------------
        if (p === "/auth/github" && req.method === "GET") {
          const state = randomBytes(16).toString("base64url");
          const back = safeReturn(url.searchParams.get("return"));
          return redirect(github.authorizeUrl(state, redirectUri), cookie(STATE_COOKIE, sign(`${state}|${back}`, now() + 10 * 60_000, config.sessionSecret), 600));
        }
        if (p === "/auth/github/callback" && req.method === "GET") {
          const saved = verify(parseCookies(req.headers.get("cookie"))[STATE_COOKIE], config.sessionSecret, now());
          const [state, ...rest] = (saved ?? "").split("|");
          const got = url.searchParams.get("state") ?? "";
          if (!saved || !state || !safeEqual(state, got)) return page("Sign-in failed", "<p>This sign-in link is not valid any more. <a href=\"/\">Start again</a>.</p>", 400);
          const code = url.searchParams.get("code");
          if (!code) return page("Sign-in cancelled", "<p>GitHub did not give a code. <a href=\"/\">Back</a></p>", 400);
          let user: UserDoc;
          try {
            user = await store.upsertGithubUser(await github.profileFor(code, redirectUri), now());
          } catch (e) {
            console.warn("GitHub sign-in failed:", e instanceof Error ? e.message : e);
            return page("Sign-in failed", "<p>GitHub sign-in did not work. <a href=\"/\">Try again</a>.</p>", 502);
          }
          const expires = now() + SESSION_DAYS * 86_400_000;
          return redirect(safeReturn(rest.join("|")), cookie(SESSION_COOKIE, sign(user.id, expires, config.sessionSecret), SESSION_DAYS * 86_400), cookie(STATE_COOKIE, "", 0));
        }
        if (p === "/auth/logout" && req.method === "POST" && (!req.headers.get("origin") || req.headers.get("origin") === config.publicUrl)) return redirect("/", cookie(SESSION_COOKIE, "", 0));

        // --- website -----------------------------------------------------------------------
        if (ui && req.method === "GET") {
          // the UI build: its assets are public, the page itself only for a signed-in person
          const asset = await ui.file(p);
          if (asset) return asset;
          if (p === "/api/version") return json({ ui: await ui.buildId(), protocol: PROTOCOL_VERSION, relay: true });
        }
        if (p === "/" && req.method === "GET") {
          const u = await userOf(req);
          const index = u && ui ? await ui.index() : undefined;
          if (index) return new Response(index, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
          return u
            ? page("Maalem", `<p>Signed in as <b>${esc(u.login)}</b>.</p><div id="app"></div><form method="post" action="/auth/logout"><button>Sign out</button></form><script type="module" src="/app.js"></script>`)
            : page("Sign in", `<p class="tag">Supervise your coding agents, from anywhere.</p><p>Sign in to find your daemons and their workspaces from your phone.</p><p class="cta"><a class="btn" href="/auth/github">${GITHUB_MARK}Sign in with GitHub</a></p>`);
        }
        if (p === "/pair" && req.method === "GET") {
          const code = url.searchParams.get("code") ?? "";
          const u = await userOf(req);
          if (!u) return redirect(`/auth/github?return=${encodeURIComponent(`/pair?code=${code}`)}`);
          const d = await pairing.describe(code);
          if (!d) return page("Pair a daemon", "<p>This code is not valid any more. Ask the daemon for a new one.</p>", 404);
          return page(
            "Pair a daemon",
            `<p>Attach the daemon <b>${esc(d.daemonName)}</b> to your account <b>${esc(u.login)}</b>?</p><p>Code: <code>${esc(code)}</code>. Only approve it if you started this on your own machine.</p><form method="post" action="/pair"><input type="hidden" name="code" value="${esc(code)}"><button class="btn">Approve</button></form>`,
          );
        }
        if (p === "/pair" && req.method === "POST") {
          const u = await userOf(req);
          if (!u) return redirect("/auth/github");
          if (req.headers.get("origin") && req.headers.get("origin") !== config.publicUrl) return page("Refused", "<p>Cross-site request.</p>", 403);
          const code = String((await req.formData()).get("code") ?? "");
          return (await pairing.approve(code, u.id))
            ? page("Paired", "<p>Done: the daemon will be connected in a few seconds. You can close this page.</p>")
            : page("Pair a daemon", "<p>This code is not valid any more.</p>", 400);
        }

        // --- API for the signed-in person --------------------------------------------------
        if (p === "/api/me" && req.method === "GET") {
          const u = await userOf(req);
          return u ? json({ relay: true, user: { id: u.id, login: u.login, name: u.name, avatarUrl: u.avatarUrl }, ice: iceFor(config.ice, config.turn, u.id, now()), ...(config.previewUrl ? { preview: config.previewUrl } : {}) }) : json({ error: "not signed in" }, 401);
        }
        if (p === "/api/daemons" && req.method === "GET") {
          const u = await userOf(req);
          return u ? json({ daemons: await hub.listFor(u.id) }) : json({ error: "not signed in" }, 401);
        }
        const del = /^\/api\/daemons\/([\w-]+)$/.exec(p);
        if (del && req.method === "DELETE") {
          const u = await userOf(req);
          if (!u) return json({ error: "not signed in" }, 401);
          if (!(await store.deleteDaemon(del[1]!, u.id))) return json({ error: "unknown daemon" }, 404);
          await hub.daemonRemoved(del[1]!, u.id);
          return json({ ok: true });
        }

        // --- API for a daemon being attached -----------------------------------------------
        if (p === "/api/pair" && req.method === "POST") {
          if (!tooMany(`start:${clientIp(req, srv.requestIP(req)?.address)}`)) return json({ error: "too many requests" }, 429);
          const body = pairStart.safeParse(await req.json().catch(() => null));
          return body.success ? json(await pairing.start(body.data.name)) : json({ error: "a name is needed" }, 400);
        }
        if (p === "/api/pair/poll" && req.method === "POST") {
          if (!tooMany(`poll:${clientIp(req, srv.requestIP(req)?.address)}`)) return json({ error: "too many requests" }, 429);
          const body = pairPoll.safeParse(await req.json().catch(() => null));
          return body.success ? json(await pairing.poll(body.data.code, body.data.deviceSecret)) : json({ error: "bad request" }, 400);
        }

        // --- WebSockets --------------------------------------------------------------------
        if (p === "/daemon/ws") {
          const d = await daemonOf(req);
          if (!d) return new Response("unauthorized", { status: 401 });
          return srv.upgrade(req, { data: { kind: "daemon", daemonId: d.id } }) ? undefined : new Response("expected a WebSocket", { status: 426 });
        }
        if (p === "/app/ws") {
          const u = await userOf(req);
          if (!u) return new Response("unauthorized", { status: 401 });
          const origin = req.headers.get("origin");
          if (origin && origin !== config.publicUrl) return new Response("forbidden", { status: 403 });
          return srv.upgrade(req, { data: { kind: "app", user: u } }) ? undefined : new Response("expected a WebSocket", { status: 426 });
        }
        if (p === "/healthz") return json({ ok: true, ...hub.onlineCount() });
        return new Response("not found", { status: 404 });
      } catch (e) {
        console.error("relay request failed:", e instanceof Error ? e.message : e);
        return json({ error: "internal error" }, 500);
      }
    },
    websocket: {
      maxPayloadLength: 9 * 1024 * 1024,
      idleTimeout: 120,
      sendPings: true,
      async open(ws) {
        const d = ws.data;
        const conn = { send: (m: unknown) => void ws.send(JSON.stringify(m)), close: (c?: number, r?: string) => void ws.close(c, r) };
        d.conn = conn as Conn<never>;
        if (d.kind === "daemon") {
          const doc = await store.daemon(d.daemonId!);
          if (!doc) return void ws.close(4003, "unknown daemon");
          await hub.daemonOnline(doc, conn as Conn<RelayToDaemon>);
        } else {
          d.appId = await hub.appOnline(d.user!, conn as Conn<RelayToApp>);
        }
      },
      async message(ws, raw) {
        const d = ws.data;
        let msg: unknown;
        try {
          msg = JSON.parse(typeof raw === "string" ? raw : raw.toString());
        } catch {
          return void ws.close(1003, "not JSON");
        }
        if (d.kind === "daemon") {
          const m = daemonToRelay.safeParse(msg);
          if (m.success) await hub.daemonMessage(d.daemonId!, m.data);
        } else if (d.appId) {
          const m = appToRelay.safeParse(msg);
          if (m.success) await hub.appMessage(d.appId, m.data);
          else ws.send(JSON.stringify({ t: "error", message: "bad message" }));
        }
      },
      async close(ws) {
        const d = ws.data;
        if (d.kind === "daemon" && d.daemonId && d.conn) await hub.daemonGone(d.daemonId, d.conn as Conn<RelayToDaemon>);
        if (d.kind === "app" && d.appId) hub.appGone(d.appId);
      },
    },
  });

  // keep dead connections from lingering: the transports ping, the hub only needs the liveness it already gets from them
  return { port: server.port ?? config.port, hub, stop: () => void server.stop(true) };
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
