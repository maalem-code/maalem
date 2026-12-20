import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { RelayConfig } from "./config.js";
import { GithubOAuth } from "./github.js";
import { startRelayServer, type RelayServer } from "./server.js";
import { MemoryStore } from "./store.js";

// A fake GitHub on a local port: the real flow, no network.
let gh: ReturnType<typeof Bun.serve>;
let ghUser = { id: 7, login: "ana", name: "Ana", avatar_url: "http://a/png" };
beforeAll(() => {
  gh = Bun.serve({
    port: 0,
    async fetch(req) {
      const u = new URL(req.url);
      if (u.pathname === "/token") return Response.json((await req.json()).code === "good" ? { access_token: "gho_ok" } : { error: "bad_verification_code" });
      if (u.pathname === "/user") return req.headers.get("authorization") === "Bearer gho_ok" ? Response.json(ghUser) : new Response("", { status: 401 });
      return new Response("", { status: 404 });
    },
  });
});
afterAll(() => gh.stop(true));

const PUBLIC = "http://relay.test";
function boot(o: { relay?: boolean; uiDir?: string } = {}) {
  const store = new MemoryStore();
  const config: RelayConfig = { port: 0, publicUrl: PUBLIC, github: { clientId: "cid", clientSecret: "sec" }, sessionSecret: "test-secret", mongoUri: undefined, mongoDb: undefined, ice: { stun: ["stun:relay.test:3478"], relayFallback: o.relay ?? true }, stunPort: 0, ...(o.uiDir ? { uiDir: o.uiDir } : {}) };
  const github = new GithubOAuth({ clientId: "cid", clientSecret: "sec", authorizeUrl: `http://127.0.0.1:${gh.port}/authorize`, tokenUrl: `http://127.0.0.1:${gh.port}/token`, apiUrl: `http://127.0.0.1:${gh.port}` });
  const server = startRelayServer({ config, store, github });
  return { server, store, base: `http://127.0.0.1:${server.port}` };
}
const setCookie = (r: Response, name: string) => r.headers.getSetCookie().map((c) => c.split(";")[0]!).find((c) => c.startsWith(`${name}=`));

async function signIn(base: string, back = "/") {
  const start = await fetch(`${base}/auth/github?return=${encodeURIComponent(back)}`, { redirect: "manual" });
  const state = new URL(start.headers.get("location")!).searchParams.get("state")!;
  const stateCookie = setCookie(start, "maalem_relay_state")!;
  const cb = await fetch(`${base}/auth/github/callback?code=good&state=${state}`, { redirect: "manual", headers: { cookie: stateCookie } });
  return { cb, cookie: setCookie(cb, "maalem_relay")! };
}

/** A WebSocket collecting what it receives. */
function open(url: string, headers: Record<string, string> = {}) {
  const ws = new WebSocket(url, { headers } as never);
  const got: Record<string, unknown>[] = [];
  const waiters: (() => void)[] = [];
  ws.onmessage = (e) => { got.push(JSON.parse(String(e.data))); waiters.splice(0).forEach((w) => w()); };
  const ready = new Promise<void>((res, rej) => { ws.onopen = () => res(); ws.onerror = () => rej(new Error("ws error")); });
  const until = async (pred: (m: Record<string, unknown>) => boolean, ms = 3000): Promise<Record<string, unknown>> => {
    const end = Date.now() + ms;
    for (;;) {
      const m = got.find(pred);
      if (m) return m;
      if (Date.now() > end) throw new Error(`timeout; got ${JSON.stringify(got.map((g) => g.t))}`);
      await new Promise<void>((r) => { waiters.push(r); setTimeout(r, 50); });
    }
  };
  return { ws, got, ready, until, send: (m: unknown) => ws.send(JSON.stringify(m)) };
}

describe("sign-in with GitHub", () => {
  test("the whole flow gives a signed session cookie, and /api/me knows the person", async () => {
    const { server, base } = boot();
    const { cb, cookie } = await signIn(base);
    expect(cb.status).toBe(302);
    expect(cb.headers.get("location")).toBe("/");
    expect(cb.headers.getSetCookie().join(";")).toContain("HttpOnly");
    const me = await (await fetch(`${base}/api/me`, { headers: { cookie } })).json();
    expect(me.user.login).toBe("ana");
    expect(me.ice.stun).toEqual(["stun:relay.test:3478"]);
    server.stop();
  });
  test("not signed in: 401 on the API", async () => {
    const { server, base } = boot();
    expect((await fetch(`${base}/api/me`)).status).toBe(401);
    expect((await fetch(`${base}/api/daemons`)).status).toBe(401);
    expect((await fetch(`${base}/api/me`, { headers: { cookie: "maalem_relay=forged.1.x" } })).status).toBe(401);
    server.stop();
  });
  test("a callback with the wrong state, no state cookie, or a refused code does not sign anyone in", async () => {
    const { server, base } = boot();
    const start = await fetch(`${base}/auth/github`, { redirect: "manual" });
    const stateCookie = setCookie(start, "maalem_relay_state")!;
    const wrong = await fetch(`${base}/auth/github/callback?code=good&state=nope`, { redirect: "manual", headers: { cookie: stateCookie } });
    expect(wrong.status).toBe(400);
    expect(setCookie(wrong, "maalem_relay")).toBeUndefined();
    expect((await fetch(`${base}/auth/github/callback?code=good&state=x`, { redirect: "manual" })).status).toBe(400);
    const state = new URL(start.headers.get("location")!).searchParams.get("state")!;
    const bad = await fetch(`${base}/auth/github/callback?code=refused&state=${state}`, { redirect: "manual", headers: { cookie: stateCookie } });
    expect(bad.status).toBe(502);
    expect(setCookie(bad, "maalem_relay")).toBeUndefined();
    server.stop();
  });
  test("the return address stays on the site", async () => {
    const { server, base } = boot();
    for (const evil of ["//evil.test/x", "https://evil.test", "/\\evil.test", "javascript:alert(1)"]) {
      const { cb } = await signIn(base, evil);
      expect(cb.headers.get("location")).toBe("/");
    }
    expect((await signIn(base, "/pair?code=AAAA-BBBB")).cb.headers.get("location")).toBe("/pair?code=AAAA-BBBB");
    server.stop();
  });
  test("the same GitHub identity is the same account the next time", async () => {
    const { server, store, base } = boot();
    const a = await signIn(base);
    const b = await signIn(base);
    const id = async (cookie: string) => ((await (await fetch(`${base}/api/me`, { headers: { cookie } })).json()) as { user: { id: string } }).user.id;
    expect(await id(a.cookie)).toBe(await id(b.cookie));
    expect(await store.user(await id(a.cookie))).toBeDefined();
    server.stop();
  });
});

describe("pairing a daemon over HTTP", () => {
  test("daemon asks, the person approves on the website, the daemon gets a token that opens its WebSocket", async () => {
    const { server, base } = boot();
    const started = await (await fetch(`${base}/api/pair`, { method: "POST", body: JSON.stringify({ name: "laptop" }) })).json();
    expect(started.code).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    const poll = () => fetch(`${base}/api/pair/poll`, { method: "POST", body: JSON.stringify({ code: started.code, deviceSecret: started.deviceSecret }) }).then((r) => r.json());
    expect(await poll()).toEqual({ status: "pending" });

    // not signed in: the approval page sends the person through GitHub, then back to the code
    const anon = await fetch(`${base}/pair?code=${started.code}`, { redirect: "manual" });
    expect(anon.headers.get("location")).toContain("/auth/github?return=");
    const { cookie } = await signIn(base, `/pair?code=${started.code}`);
    const view = await fetch(`${base}/pair?code=${started.code}`, { headers: { cookie } });
    expect(await view.text()).toContain("laptop");
    const approve = await fetch(`${base}/pair`, { method: "POST", headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, body: `code=${started.code}` });
    expect(approve.status).toBe(200);

    const done = await poll();
    expect(done.status).toBe("approved");
    expect((await poll()).status).toBe("expired"); // the token is handed over once

    const d = open(`ws://127.0.0.1:${server.port}/daemon/ws`, { authorization: `Bearer ${done.daemonToken}` });
    await d.ready;
    expect((await d.until((m) => m.t === "ready")).daemonId).toBe(done.daemonId);
    const list = await (await fetch(`${base}/api/daemons`, { headers: { cookie } })).json();
    expect(list.daemons).toMatchObject([{ id: done.daemonId, name: "laptop", online: true }]);
    d.ws.close();
    server.stop();
  });
  test("approving needs a signed-in person, and a foreign origin is refused", async () => {
    const { server, base } = boot();
    const s = await (await fetch(`${base}/api/pair`, { method: "POST", body: JSON.stringify({ name: "x" }) })).json();
    const anon = await fetch(`${base}/pair`, { method: "POST", redirect: "manual", body: `code=${s.code}`, headers: { "content-type": "application/x-www-form-urlencoded" } });
    expect(anon.status).toBe(302);
    const { cookie } = await signIn(base);
    const cross = await fetch(`${base}/pair`, { method: "POST", headers: { cookie, origin: "http://evil.test", "content-type": "application/x-www-form-urlencoded" }, body: `code=${s.code}` });
    expect(cross.status).toBe(403);
    expect((await (await fetch(`${base}/api/pair/poll`, { method: "POST", body: JSON.stringify({ code: s.code, deviceSecret: s.deviceSecret }) })).json()).status).toBe("pending");
    server.stop();
  });
  test("bad requests and a flood of guesses are refused", async () => {
    const { server, base } = boot();
    expect((await fetch(`${base}/api/pair`, { method: "POST", body: "{}" })).status).toBe(400);
    expect((await fetch(`${base}/api/pair/poll`, { method: "POST", body: "nope" })).status).toBe(400);
    let last = 200;
    for (let i = 0; i < 40; i++) last = (await fetch(`${base}/api/pair/poll`, { method: "POST", body: JSON.stringify({ code: "AAAA-AAAA", deviceSecret: "x".repeat(12) }) })).status;
    expect(last).toBe(429);
    server.stop();
  });
});

describe("WebSockets", () => {
  async function paired(base: string, server: RelayServer) {
    const { cookie } = await signIn(base);
    const s = await (await fetch(`${base}/api/pair`, { method: "POST", body: JSON.stringify({ name: "laptop" }) })).json();
    await fetch(`${base}/pair`, { method: "POST", headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, body: `code=${s.code}` });
    const done = await (await fetch(`${base}/api/pair/poll`, { method: "POST", body: JSON.stringify({ code: s.code, deviceSecret: s.deviceSecret }) })).json();
    const daemon = open(`ws://127.0.0.1:${server.port}/daemon/ws`, { authorization: `Bearer ${done.daemonToken}` });
    await daemon.ready;
    const app = open(`ws://127.0.0.1:${server.port}/app/ws`, { cookie });
    await app.ready;
    return { cookie, done, daemon, app };
  }

  test("a page and its daemon introduce themselves, signal and exchange frames through the service", async () => {
    const { server, base } = boot();
    const { done, daemon, app } = await paired(base, server);
    await app.until((m) => m.t === "me");
    daemon.send({ t: "hello", name: "Ana's laptop", version: "1", sessions: [{ id: "s1", title: "Fix login", state: "idle", agent: "claude-code" }] });
    const list = await app.until((m) => m.t === "daemons" && (m.list as { name: string }[])[0]?.name === "Ana's laptop");
    expect((list.list as { sessions: unknown[] }[])[0]!.sessions).toMatchObject([{ title: "Fix login" }]);

    app.send({ t: "connect", daemon: done.daemonId });
    const peer = (await app.until((m) => m.t === "connected")).peer as string;
    expect((await daemon.until((m) => m.t === "peer")).peer).toBe(peer);
    app.send({ t: "signal", daemon: done.daemonId, data: { sdp: "offer" } });
    expect(await daemon.until((m) => m.t === "signal")).toMatchObject({ peer, data: { sdp: "offer" } });
    daemon.send({ t: "signal", peer, data: { sdp: "answer" } });
    expect(await app.until((m) => m.t === "signal")).toMatchObject({ daemon: done.daemonId, data: { sdp: "answer" } });
    app.send({ t: "frame", daemon: done.daemonId, data: '{"t":"hello"}' });
    expect(await daemon.until((m) => m.t === "frame")).toMatchObject({ peer, data: '{"t":"hello"}' });
    daemon.send({ t: "frame", peer, data: '{"t":"sessions"}' });
    expect(await app.until((m) => m.t === "frame")).toMatchObject({ data: '{"t":"sessions"}' });
    daemon.ws.close();
    await app.until((m) => m.t === "daemon_offline");
    app.ws.close();
    server.stop();
  });

  test("no token, a wrong token, no cookie or a foreign origin cannot open a socket", async () => {
    const { server, base } = boot();
    const { cookie } = await signIn(base);
    expect((await fetch(`${base}/daemon/ws`)).status).toBe(401);
    expect((await fetch(`${base}/daemon/ws`, { headers: { authorization: "Bearer mld_wrong" } })).status).toBe(401);
    expect((await fetch(`${base}/app/ws`)).status).toBe(401);
    expect((await fetch(`${base}/app/ws`, { headers: { cookie, origin: "http://evil.test" } })).status).toBe(403);
    server.stop();
  });

  test("removing a daemon from the account cuts it off", async () => {
    const { server, base } = boot();
    const { cookie, done, daemon } = await paired(base, server);
    const closed = new Promise<number>((res) => (daemon.ws.onclose = (e) => res(e.code)));
    const del = await fetch(`${base}/api/daemons/${done.daemonId}`, { method: "DELETE", headers: { cookie } });
    expect((await del.json()).ok).toBe(true);
    expect(await closed).toBe(4001);
    expect((await fetch(`${base}/daemon/ws`, { headers: { authorization: `Bearer ${done.daemonToken}` } })).status).toBe(401); // its token is gone
    expect((await fetch(`${base}/api/daemons/${done.daemonId}`, { method: "DELETE", headers: { cookie } })).status).toBe(404);
    server.stop();
  });

  test("another account cannot see or remove my daemon, nor reach it", async () => {
    const { server, base } = boot();
    const { done, daemon } = await paired(base, server);
    ghUser = { id: 8, login: "bob", name: "Bob", avatar_url: "" };
    const bob = await signIn(base);
    ghUser = { id: 7, login: "ana", name: "Ana", avatar_url: "http://a/png" };
    expect((await (await fetch(`${base}/api/daemons`, { headers: { cookie: bob.cookie } })).json()).daemons).toEqual([]);
    expect((await fetch(`${base}/api/daemons/${done.daemonId}`, { method: "DELETE", headers: { cookie: bob.cookie } })).status).toBe(404);
    const app = open(`ws://127.0.0.1:${server.port}/app/ws`, { cookie: bob.cookie });
    await app.ready;
    app.send({ t: "connect", daemon: done.daemonId });
    expect((await app.until((m) => m.t === "daemon_offline")).daemon).toBe(done.daemonId);
    expect(daemon.got.some((m) => m.t === "peer")).toBe(false);
    app.ws.close();
    daemon.ws.close();
    server.stop();
  });

  test("frames are refused when the service is set not to relay", async () => {
    const { server, base } = boot({ relay: false });
    const { done, daemon, app } = await paired(base, server);
    app.send({ t: "connect", daemon: done.daemonId });
    await app.until((m) => m.t === "connected");
    app.send({ t: "frame", daemon: done.daemonId, data: "x" });
    expect((await app.until((m) => m.t === "error")).message).toContain("does not relay");
    expect(daemon.got.some((m) => m.t === "frame")).toBe(false);
    app.ws.close();
    daemon.ws.close();
    server.stop();
  });
});

describe("the UI build", () => {
  function fakeUi() {
    const dir = mkdtempSync(path.join(os.tmpdir(), "relay-ui-"));
    mkdirSync(path.join(dir, "assets"));
    writeFileSync(path.join(dir, "index.html"), '<html><script type="module" src="/assets/index-abc.js"></script>UI</html>');
    writeFileSync(path.join(dir, "assets", "index-abc.js"), "console.log(1)");
    writeFileSync(path.join(dir, "secret.txt"), "nope");
    return dir;
  }
  test("signed in: the UI at /, assets public, build id for the self-reload check", async () => {
    const { server, base } = boot({ uiDir: fakeUi() });
    expect(await (await fetch(`${base}/`)).text()).toContain("Sign in with GitHub"); // not signed in: the landing page, not the UI
    const { cookie } = await signIn(base);
    expect(await (await fetch(`${base}/`, { headers: { cookie } })).text()).toContain(">UI<");
    const asset = await fetch(`${base}/assets/index-abc.js`);
    expect(asset.status).toBe(200);
    expect(asset.headers.get("content-type")).toContain("javascript");
    const v = await (await fetch(`${base}/api/version`)).json();
    expect(v).toEqual({ ui: "/assets/index-abc.js", protocol: 1, relay: true });
    expect((await (await fetch(`${base}/api/me`, { headers: { cookie } })).json()).relay).toBe(true);
    server.stop();
  });
  test("paths cannot leave the folder, and unknown files are 404", async () => {
    const { server, base } = boot({ uiDir: fakeUi() });
    expect((await fetch(`${base}/assets/..%2f..%2fetc%2fpasswd.txt`)).status).toBe(404);
    expect((await fetch(`${base}/assets/missing.js`)).status).toBe(404);
    server.stop();
  });
  test("without a UI build the service still works (landing page)", async () => {
    const { server, base } = boot();
    const { cookie } = await signIn(base);
    expect(await (await fetch(`${base}/`, { headers: { cookie } })).text()).toContain("Signed in as");
    expect((await fetch(`${base}/api/version`)).status).toBe(404);
    server.stop();
  });
});
