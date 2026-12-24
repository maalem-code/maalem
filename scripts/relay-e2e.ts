// The hosted service end to end: a real relay (memory store, fake GitHub), a real daemon, a page that arrives through the relay.
// Covers: GitHub sign-in, pairing a daemon from the admin's page, presence and session summaries, a page served through relayed frames
// (acting as the account that paired the daemon), refusal for another account, revocation, and the STUN server.
// usage: bun scripts/relay-e2e.ts
import { type ChildProcess, spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import WebSocket from "ws";
import { GithubOAuth } from "../packages/relay/src/github.js";
import { startRelayServer } from "../packages/relay/src/server.js";
import { MemoryStore } from "../packages/relay/src/store.js";
import { RtcSocket, type PeerConnectionLike } from "../packages/ui/src/lib/rtcsocket.js";
import { RTCPeerConnection } from "werift";
import { discoverReflexive, startStunServer } from "../packages/relay/src/stun.js";

const DAEMON_PORT = 4396;
const RELAY_PORT = 4394;
const HOLD = process.argv.includes("--hold"); // leave everything running so a browser can be pointed at it
const root = mkdtempSync(path.join(os.tmpdir(), "maalem-relay-e2e-"));
const t0 = Date.now();
const log = (...a: unknown[]) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...a);
let failures = 0;
const check = (ok: boolean, what: string, extra = "") => {
  if (!ok) failures++;
  log(ok ? "PASS" : "FAIL", what, extra);
};
const until = async <T>(f: () => T | undefined | Promise<T | undefined>, what: string, ms = 15_000): Promise<T> => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await f();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timeout waiting for: ${what}`);
    await new Promise((r) => setTimeout(r, 100));
  }
};

/** werift behind the browser's RTCPeerConnection shape (what `RtcSocket` uses). */
function weriftPc(cfg: { iceServers: { urls: string[]; username?: string; credential?: string }[] }): PeerConnectionLike {
  const pc = new RTCPeerConnection({ iceServers: cfg.iceServers });
  const shim: any = {
    connectionState: "new",
    onicecandidate: null,
    onconnectionstatechange: null,
    get localDescription() { return pc.localDescription; },
    createDataChannel(label: string) {
      const dc = pc.createDataChannel(label);
      const wrap: any = { get readyState() { return dc.readyState; }, onopen: null, onclose: null, onmessage: null, send: (d: string) => dc.send(d), close: () => dc.close() };
      dc.stateChanged.subscribe((st) => { if (st === "open") wrap.onopen?.(); if (st === "closed") wrap.onclose?.(); });
      dc.onMessage.subscribe((d) => wrap.onmessage?.({ data: typeof d === "string" ? d : Buffer.from(d) }));
      return wrap;
    },
    createOffer: () => pc.createOffer(),
    setLocalDescription: (d: any) => pc.setLocalDescription(d),
    setRemoteDescription: (d: any) => pc.setRemoteDescription(d),
    addIceCandidate: (c: any) => pc.addIceCandidate(c),
    close: () => void pc.close(),
  };
  pc.onIceCandidate.subscribe((c) => shim.onicecandidate?.({ candidate: c ? { candidate: c.candidate, sdpMid: c.sdpMid ?? null, sdpMLineIndex: c.sdpMLineIndex ?? null } : null }));
  pc.connectionStateChange.subscribe((st) => { shim.connectionState = st; shim.onconnectionstatechange?.(); });
  return shim as PeerConnectionLike;
}

// --- fake GitHub -------------------------------------------------------------------------
let ghUser = { id: 7, login: "ana", name: "Ana", avatar_url: "" };
const gh = Bun.serve({ port: 0, async fetch(req) {
  const u = new URL(req.url);
  if (u.pathname === "/authorize") return Response.redirect(`${u.searchParams.get("redirect_uri")}?code=good&state=${u.searchParams.get("state")}`, 302);
  if (u.pathname === "/token") return Response.json({ access_token: "gho_ok" });
  if (u.pathname === "/user") return Response.json(ghUser);
  return new Response("", { status: 404 });
} });

// --- relay -------------------------------------------------------------------------------
const store = new MemoryStore();
const stun = await startStunServer(0, "127.0.0.1");
let relayBase = "";
const relay = startRelayServer({
  config: { port: RELAY_PORT, publicUrl: `http://127.0.0.1:${RELAY_PORT}`, previewUrl: `http://preview.localhost:${RELAY_PORT}`, uiDir: path.resolve(process.env.RELAY_UI ?? "packages/ui/dist"), github: { clientId: "c", clientSecret: "s" }, sessionSecret: "e2e-secret", mongoUri: undefined, mongoDb: undefined, ice: { stun: [`stun:127.0.0.1:${stun.port}`], relayFallback: false }, stunPort: 0 },
  store,
  github: new GithubOAuth({ clientId: "c", clientSecret: "s", authorizeUrl: `http://127.0.0.1:${gh.port}/authorize`, tokenUrl: `http://127.0.0.1:${gh.port}/token`, apiUrl: `http://127.0.0.1:${gh.port}` }),
});
relayBase = `http://127.0.0.1:${relay.port}`;
// the service checks the Origin of browsers against its public URL: it was started with port 0, so scripts here send none (like a native client)

const setCookie = (r: Response, name: string) => r.headers.getSetCookie().map((c) => c.split(";")[0]!).find((c) => c.startsWith(`${name}=`));
async function signIn(back = "/") {
  const start = await fetch(`${relayBase}/auth/github?return=${encodeURIComponent(back)}`, { redirect: "manual" });
  const state = new URL(start.headers.get("location")!).searchParams.get("state")!;
  const cb = await fetch(`${relayBase}/auth/github/callback?code=good&state=${state}`, { redirect: "manual", headers: { cookie: setCookie(start, "maalem_relay_state")! } });
  return setCookie(cb, "maalem_relay")!;
}

// --- daemon ------------------------------------------------------------------------------
const dataDir = process.env.E2E_DATA ?? path.join(root, "data"); // a prepared data folder, to try things by hand with --hold
const daemon: ChildProcess = spawn("bun", ["packages/daemon/src/main.ts"], { env: { ...process.env, PORT: String(DAEMON_PORT), MAALEM_DATA: dataDir, MAALEM_OWNER: "Lionel" }, stdio: ["ignore", "pipe", "pipe"] });
daemon.stderr!.on("data", (d) => process.stderr.write(`  [daemon] ${d}`));
let out = "";
daemon.stdout!.on("data", (d) => (out += d));
await until(() => out.includes("maalem daemon") || undefined, "daemon start", 20_000);
const ownerToken = (await Bun.file(path.join(dataDir, "owner.token")).text()).trim();

function open(url: string, headers: Record<string, string>) {
  const ws = new WebSocket(url, { headers });
  const got: any[] = [];
  ws.on("message", (d) => got.push(JSON.parse(String(d))));
  const ready = new Promise<void>((res, rej) => (ws.once("open", () => res()), ws.once("error", rej)));
  return { ws, got, ready, send: (m: unknown) => ws.send(JSON.stringify(m)) };
}

try {
  log("== STUN");
  const reflex = await discoverReflexive("127.0.0.1", stun.port, 2000);
  check(reflex?.address === "127.0.0.1", "the STUN server tells a client its address", JSON.stringify(reflex));

  log("== the preview origin is a host of its own with a few files and nothing else");
  const asPreview = (p: string) => fetch(`${relayBase}${p}`, { headers: { host: `preview.localhost:${RELAY_PORT}` } });
  const sw = await asPreview("/__maalem/sw.js");
  check(sw.status === 200 && sw.headers.get("service-worker-allowed") === "/", "it serves the service worker");
  check((await (await asPreview("/__maalem/shell.html")).text()).includes(`data-app="${relayBase}"`), "the frame only takes orders from the service's pages");
  check((await asPreview("/api/me")).status === 404 && (await asPreview("/__maalem/../server.ts")).status === 404, "none of the service's routes, no other file");

  log("== the admin of the daemon attaches it to the service");
  const admin = open(`ws://127.0.0.1:${DAEMON_PORT}/ws`, { authorization: `Bearer ${ownerToken}` });
  await admin.ready;
  admin.send({ t: "hello", workspaceId: "", cursors: {} });
  await until(() => admin.got.find((m) => m.t === "relay_status"), "initial relay_status");
  check(admin.got.find((m) => m.t === "relay_status").status.state === "off", "the link starts off");
  admin.send({ t: "relay_connect", url: relayBase });
  const pairing = await until(() => admin.got.find((m) => m.t === "relay_status" && m.status.state === "pairing"), "a pairing code");
  const code: string = pairing.status.code;
  check(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(code), "the daemon shows a pairing code", code);

  log("== the person signs in with GitHub and approves the code");
  const cookie = await signIn(`/pair?code=${code}`);
  const approve = await fetch(`${relayBase}/pair`, { method: "POST", headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, body: `code=${code}` });
  check(approve.status === 200, "approval accepted");
  await until(() => admin.got.find((m) => m.t === "relay_status" && m.status.state === "online"), "daemon online", 20_000);
  check(true, "the daemon connected to the service");

  log("== the session list reaches the account");
  admin.send({ t: "hello", workspaceId: "", cursors: {} });
  const daemons = async () => (await (await fetch(`${relayBase}/api/daemons`, { headers: { cookie } })).json()).daemons as any[];
  const mine = await until(async () => (await daemons())[0], "daemon in the account list");
  check(mine.online === true && typeof mine.name === "string", "the account sees its daemon, online", mine.name);

  log("== a page arrives through the service and connects directly (WebRTC)");
  // the real page code (RtcSocket) with werift standing in for the browser's WebRTC, so the whole chain is exercised
  const pageSock = new RtcSocket(`ws://127.0.0.1:${relay.port}/app/ws`, mine.id, {
    makeRaw: (u) => new WebSocket(u, { headers: { cookie } }) as never,
    makePc: (cfg) => weriftPc(cfg),
  });
  const received: any[] = [];
  let sockOpen = false;
  pageSock.onopen = () => (sockOpen = true);
  pageSock.onmessage = (m) => received.push(JSON.parse(String(m.data)));
  let closedWith: number | undefined;
  pageSock.onclose = (e) => (closedWith = e.code);
  await until(() => sockOpen || undefined, "the data channel to open", 30_000);
  check(true, "the direct data channel opened between the page and the daemon");
  const first = await until(() => received.find((m) => m.t === "me"), "the daemon's `me` over the channel");
  check(first.user.name === "Lionel" && first.user.role === "admin", "the page acts as the account that paired the daemon", first.user.name);
  check(!!received.find((m) => m.t === "workspaces") && !!received.find((m) => m.t === "repos"), "the usual initial messages arrive");
  pageSock.send(JSON.stringify({ t: "ping" }));
  await until(() => received.find((m) => m.t === "pong"), "pong over the channel");
  check(true, "a request sent by the page is answered by the daemon");
  const big = "x".repeat(200_000);
  pageSock.send(JSON.stringify({ t: "ping", pad: big }));
  await until(() => received.filter((m) => m.t === "pong").length >= 2, "pong for a big message");
  check(true, "a message of 200 KB goes through (cut and put together)");

  log("== the service carries no traffic");
  const probe = open(`ws://127.0.0.1:${relay.port}/app/ws`, { cookie });
  await probe.ready;
  await until(() => probe.got.find((m) => m.t === "me"), "probe me");
  probe.send({ t: "connect", daemon: mine.id });
  await until(() => probe.got.find((m) => m.t === "connected"), "probe connected");
  probe.send({ t: "frame", daemon: mine.id, data: JSON.stringify({ t: "ping" }) });
  await until(() => probe.got.find((m) => m.t === "error"), "frames refused");
  check(true, "the service refuses to relay frames", String(probe.got.find((m) => m.t === "error")?.message));
  await new Promise((r) => setTimeout(r, 500));
  check(!probe.got.some((m) => m.t === "frame"), "and nothing came back through it");
  probe.ws.close();

  pageSock.send(JSON.stringify({ t: "relay_disconnect" }));
  await until(() => admin.got.filter((m) => m.t === "relay_status").at(-1)?.status.state === "off", "detached by the page", 10_000);
  check(true, "an admin reaching the daemon over the channel can detach it");
  await until(() => closedWith !== undefined || undefined, "the page's socket to close", 10_000);
  check(true, "the page's socket closes when the daemon detaches", String(closedWith));

  log("== another GitHub account cannot reach the daemon");
  ghUser = { id: 8, login: "bob", name: "Bob", avatar_url: "" };
  const bobCookie = await signIn();
  const bob = open(`ws://127.0.0.1:${relay.port}/app/ws`, { cookie: bobCookie });
  await bob.ready;
  await until(() => bob.got.find((m) => m.t === "me"), "bob me");
  bob.send({ t: "connect", daemon: mine.id });
  await until(() => bob.got.find((m) => m.t === "daemon_offline"), "refusal");
  check(true, "another account is told the daemon is not there");
  check((await (await fetch(`${relayBase}/api/daemons`, { headers: { cookie: bobCookie } })).json()).daemons.length === 0, "and does not see it in its list");
  bob.ws.close();
  admin.ws.close();
  if (HOLD) {
    // pair again so a browser has a daemon to open
    const a2 = open(`ws://127.0.0.1:${DAEMON_PORT}/ws`, { authorization: `Bearer ${ownerToken}` });
    await a2.ready;
    a2.send({ t: "relay_connect", url: relayBase });
    const p2 = await until(() => a2.got.find((m) => m.t === "relay_status" && m.status.state === "pairing"), "second pairing");
    ghUser = { id: 7, login: "ana", name: "Ana", avatar_url: "" };
    const c2 = await signIn();
    await fetch(`${relayBase}/pair`, { method: "POST", headers: { cookie: c2, "content-type": "application/x-www-form-urlencoded" }, body: `code=${p2.status.code}` });
    await until(() => a2.got.find((m) => m.t === "relay_status" && m.status.state === "online"), "online again", 20_000);
    console.log(`HOLDING: open ${relayBase}/ (GitHub is faked); Ctrl-C to stop`);
    await new Promise(() => {});
  }
} catch (e) {
  failures++;
  log("ERROR", e instanceof Error ? e.message : e);
} finally {
  daemon.kill("SIGINT");
  relay.stop();
  stun.stop();
  gh.stop(true);
  await new Promise((r) => setTimeout(r, 500));
}
console.log(failures ? `${failures} CHECK(S) FAILED` : "ALL CHECKS PASSED");
process.exit(failures ? 1 : 0);
