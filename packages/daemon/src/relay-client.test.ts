import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { UserInfo, WorkspaceBrief } from "@maalem/protocol";
import { PeerSocket, RelayClient, type RelayStatus, type RelayWs, type RtcLike } from "./relay-client.js";
import type { RtcPeerDeps } from "./rtc-peer.js";

class FakeWs implements RelayWs {
  sent: Record<string, unknown>[] = [];
  closedWith?: number;
  onopen: RelayWs["onopen"] = null;
  onmessage: RelayWs["onmessage"] = null;
  onclose: RelayWs["onclose"] = null;
  onerror: RelayWs["onerror"] = null;
  constructor(public url: string, public headers: Record<string, string>) {}
  send(d: string) { this.sent.push(JSON.parse(d)); }
  close(code?: number) { this.closedWith = code; }
  deliver(m: unknown) { this.onmessage?.({ data: JSON.stringify(m) }); }
  drop(code = 1006) { this.onclose?.({ code }); }
  kinds() { return this.sent.map((m) => m.t); }
}

const ana = { id: "u1", name: "Ana", role: "admin" } as UserInfo;
let dir: string;
beforeEach(() => void (dir = mkdtempSync(path.join(os.tmpdir(), "maalem-relay-client-"))));
afterEach(() => void 0);

function make(o: { workspaces?: () => WorkspaceBrief[]; account?: UserInfo | undefined; poll?: () => unknown } = {}) {
  const rtcs: { deps: RtcPeerDeps; signals: unknown[]; ended: boolean; connected: boolean }[] = [];
  const sockets: FakeWs[] = [];
  const statuses: RelayStatus[] = [];
  const attached: { sock: PeerSocket; user: UserInfo }[] = [];
  let workspaces: WorkspaceBrief[] = [{ id: "w1", name: "Back and front" }];
  const calls: string[] = [];
  const client = new RelayClient({
    dataDir: dir, name: "laptop", version: "9",
    workspaces: o.workspaces ?? (() => workspaces),
    accountFor: (id) => ("account" in o ? o.account : id === "u1" ? ana : undefined),
    attach: (sock, user) => void attached.push({ sock, user }),
    onStatus: (s) => void statuses.push(s),
    fetch: (async (url: string) => {
      calls.push(String(url));
      if (String(url).endsWith("/api/pair")) return Response.json({ code: "ABCD-EFGH", deviceSecret: "secretsecretsecret", verifyUrl: "http://relay.test/pair?code=ABCD-EFGH", expiresInSeconds: 600 });
      return Response.json(o.poll ? o.poll() : { status: "pending" });
    }) as unknown as typeof fetch,
    makeSocket: (url, headers) => { const w = new FakeWs(url, headers); sockets.push(w); return w; },
    makeRtc: (deps): RtcLike => { const r = { deps, signals: [] as unknown[], ended: false, connected: false, signal: async (x: unknown) => void r.signals.push(x), end() { r.ended = true; } }; rtcs.push(r); return r; },
    pollMs: 5, retryMinMs: 5, retryMaxMs: 20, briefsMs: 10_000,
  });
  return { client, sockets, statuses, attached, calls, rtcs, setWorkspaces: (b: WorkspaceBrief[]) => void (workspaces = b) };
}
const until = async (pred: () => boolean, ms = 2000) => { const end = Date.now() + ms; while (!pred()) { if (Date.now() > end) throw new Error("timeout"); await new Promise((r) => setTimeout(r, 5)); } };

describe("RelayClient pairing", () => {
  test("pair → the person approves → the token is kept (0600) and the daemon connects with it", async () => {
    let approved = false;
    const { client, sockets, statuses } = make({ poll: () => (approved ? { status: "approved", daemonId: "d1", daemonToken: "mld_tok" } : { status: "pending" }) });
    const p = await client.pair("http://relay.test/", "u1");
    expect(p).toEqual({ code: "ABCD-EFGH", verifyUrl: "http://relay.test/pair?code=ABCD-EFGH" });
    expect(statuses.at(-1)).toMatchObject({ state: "pairing", code: "ABCD-EFGH" });
    approved = true;
    await until(() => sockets.length === 1);
    expect(sockets[0]!.url).toBe("ws://relay.test/daemon/ws");
    expect(sockets[0]!.headers.authorization).toBe("Bearer mld_tok");
    const f = path.join(dir, "relay.json");
    expect(JSON.parse(readFileSync(f, "utf8"))).toEqual({ url: "http://relay.test", token: "mld_tok", daemonId: "d1", asUserId: "u1" });
    expect(statSync(f).mode & 0o777).toBe(0o600);
    await client.disconnect(false);
  });
  test("an expired code is reported and nothing is saved", async () => {
    const { client, statuses } = make({ poll: () => ({ status: "expired" }) });
    await client.pair("http://relay.test", "u1");
    await until(() => statuses.at(-1)?.state === "error");
    expect(existsSync(path.join(dir, "relay.json"))).toBe(false);
  });
  test("a service address that is not http(s) is refused", async () => {
    await expect(make().client.pair("ftp://x", "u1")).rejects.toThrow("must start with");
  });
  test("starting again cancels the first attempt", async () => {
    const { client, calls } = make();
    await client.pair("http://relay.test", "u1");
    await client.pair("http://relay.test", "u1");
    await client.disconnect();
    const n = calls.length;
    await new Promise((r) => setTimeout(r, 40));
    expect(calls.length).toBe(n); // nobody is polling any more
  });
});

describe("RelayClient connection", () => {
  async function online(o: Parameters<typeof make>[0] = {}) {
    const w = make({ ...o, poll: () => ({ status: "approved", daemonId: "d1", daemonToken: "mld_tok" }) });
    await w.client.pair("http://relay.test", "u1");
    await until(() => w.sockets.length === 1);
    w.sockets[0]!.deliver({ t: "ready", daemonId: "d1", ice: { stun: [], relayFallback: true } });
    return { ...w, ws: w.sockets[0]! };
  }

  test("ready → hello with the name, version and workspace names; status online", async () => {
    const { client, ws, statuses } = await online();
    expect(ws.sent[0]).toEqual({ t: "hello", name: "laptop", version: "9", workspaces: [{ id: "w1", name: "Back and front" }] });
    expect(statuses.at(-1)).toEqual({ state: "online", url: "http://relay.test" });
    await client.disconnect(false);
  });
  test("workspace names are re-sent only when they change", async () => {
    const { client, ws, setWorkspaces } = await online();
    client.refreshWorkspaces();
    expect(ws.kinds()).toEqual(["hello"]);
    setWorkspaces([{ id: "w1", name: "Renamed" }]);
    client.refreshWorkspaces();
    client.refreshWorkspaces();
    expect(ws.sent.filter((m) => m.t === "workspaces")).toHaveLength(1);
    await client.disconnect(false);
  });
  test("a ping is answered", async () => {
    const { client, ws } = await online();
    ws.deliver({ t: "ping" });
    expect(ws.kinds()).toContain("pong");
    await client.disconnect(false);
  });
  test("a lost connection is retried with the saved token, and everything is said again", async () => {
    const { client, sockets } = await online();
    sockets[0]!.drop(1006);
    await until(() => sockets.length === 2);
    expect(sockets[1]!.headers.authorization).toBe("Bearer mld_tok");
    sockets[1]!.deliver({ t: "ready", daemonId: "d1", ice: { stun: [], relayFallback: true } });
    expect(sockets[1]!.kinds()).toEqual(["hello"]);
    await client.disconnect(false);
  });
  test("being removed from the account on the service forgets the token and does not retry", async () => {
    const { client, sockets, statuses } = await online();
    sockets[0]!.drop(4001);
    await new Promise((r) => setTimeout(r, 50));
    expect(sockets).toHaveLength(1);
    expect(statuses.at(-1)).toMatchObject({ state: "error", message: expect.stringContaining("removed") });
    expect(readFileSync(path.join(dir, "relay.json"), "utf8")).toBe("{}");
    await client.disconnect(false);
  });
  test("start() reconnects a daemon that was paired before", async () => {
    const first = await online();
    await first.client.disconnect(false);
    const second = make();
    second.client.start();
    expect(second.sockets).toHaveLength(1);
    expect(second.sockets[0]!.headers.authorization).toBe("Bearer mld_tok");
    await second.client.disconnect(false);
    const none = make();
    await none.client.disconnect(true);
    const third = make();
    third.client.start();
    expect(third.sockets).toHaveLength(0); // forgotten: stays off
  });
  test("disconnect closes the socket and the pages, and forgets by default", async () => {
    const { client, ws, attached } = await online();
    ws.deliver({ t: "peer", peer: "p1", user: { id: "x", login: "ana" } });
    ws.deliver({ t: "frame", peer: "p1", data: "{}" });
    const closed = new Promise<void>((r) => attached[0]!.sock.on("close", () => r()));
    await client.disconnect();
    await closed;
    expect(ws.closedWith).toBe(1000);
    expect(client.status).toEqual({ state: "off" });
    expect(readFileSync(path.join(dir, "relay.json"), "utf8")).toBe("{}");
  });
});

describe("RelayClient pages", () => {
  async function online() {
    const w = make({ poll: () => ({ status: "approved", daemonId: "d1", daemonToken: "mld_tok" }) });
    await w.client.pair("http://relay.test", "u1");
    await until(() => w.sockets.length === 1);
    const ws = w.sockets[0]!;
    ws.deliver({ t: "ready", daemonId: "d1", ice: { stun: [], relayFallback: true } });
    return { ...w, ws };
  }

  test("a page that arrives gets a socket acting as the account that paired the daemon", async () => {
    const { client, ws, attached } = await online();
    ws.deliver({ t: "peer", peer: "p1", user: { id: "gh", login: "ana" } });
    ws.deliver({ t: "frame", peer: "p1", data: "{}" });
    expect(attached).toHaveLength(1);
    expect(attached[0]!.user.id).toBe("u1");
    await client.disconnect(false);
  });
  test("what the daemon sends goes out as frames to that page; what the page sends comes in as messages", async () => {
    const { client, ws, attached } = await online();
    ws.deliver({ t: "peer", peer: "p1", user: { id: "gh", login: "ana" } });
    ws.deliver({ t: "frame", peer: "p1", data: "{}" });
    const sock = attached[0]!.sock;
    sock.send('{"t":"me"}');
    expect(ws.sent.at(-1)).toEqual({ t: "frame", peer: "p1", data: '{"t":"me"}' });
    const got: string[] = [];
    sock.on("message", (b: Buffer) => got.push(String(b)));
    ws.deliver({ t: "frame", peer: "p1", data: '{"t":"ping"}' });
    ws.deliver({ t: "frame", peer: "nobody", data: "x" });
    expect(got).toEqual(['{"t":"ping"}']);
    await client.disconnect(false);
  });
  test("two pages are two sockets; one leaving closes only its own", async () => {
    const { client, ws, attached } = await online();
    ws.deliver({ t: "peer", peer: "p1", user: { id: "gh", login: "ana" } });
    ws.deliver({ t: "frame", peer: "p1", data: "{}" });
    ws.deliver({ t: "peer", peer: "p2", user: { id: "gh", login: "ana" } });
    ws.deliver({ t: "frame", peer: "p2", data: "{}" });
    ws.deliver({ t: "peer_gone", peer: "p1" });
    expect(attached[0]!.sock.readyState).toBe(3);
    expect(attached[1]!.sock.readyState).toBe(1);
    attached[1]!.sock.send("still works");
    expect(ws.sent.at(-1)).toMatchObject({ peer: "p2" });
    await client.disconnect(false);
  });
  test("the daemon closing a page's socket tells that page why", async () => {
    const { client, ws, attached } = await online();
    ws.deliver({ t: "peer", peer: "p1", user: { id: "gh", login: "ana" } });
    ws.deliver({ t: "frame", peer: "p1", data: "{}" });
    attached[0]!.sock.close(4401, "revoked");
    expect(ws.sent.at(-1)).toEqual({ t: "peer_close", peer: "p1", reason: "revoked" });
    attached[0]!.sock.send("after close"); // nothing goes out any more
    expect(ws.sent.filter((m) => m.t === "frame")).toEqual([]);
    await client.disconnect(false);
  });
  test("if the account the daemon acts as is gone, the page is refused", async () => {
    const { client, ws, attached } = await (async () => {
      const w = make({ account: undefined, poll: () => ({ status: "approved", daemonId: "d1", daemonToken: "mld_tok" }) });
      await w.client.pair("http://relay.test", "u1");
      await until(() => w.sockets.length === 1);
      w.sockets[0]!.deliver({ t: "ready", daemonId: "d1", ice: { stun: [], relayFallback: true } });
      return { ...w, ws: w.sockets[0]! };
    })();
    ws.deliver({ t: "peer", peer: "p1", user: { id: "gh", login: "ana" } });
    ws.deliver({ t: "frame", peer: "p1", data: "{}" });
    expect(attached).toHaveLength(0);
    expect(ws.sent.at(-1)).toMatchObject({ t: "peer_close", peer: "p1" });
    await client.disconnect(false);
  });
  test("when the relay connection drops, every page's socket closes", async () => {
    const { client, ws, attached } = await online();
    ws.deliver({ t: "peer", peer: "p1", user: { id: "gh", login: "ana" } });
    ws.deliver({ t: "frame", peer: "p1", data: "{}" });
    ws.drop(1006);
    expect(attached[0]!.sock.readyState).toBe(3);
    await client.disconnect(false);
  });
});

describe("RelayClient WebRTC", () => {
  async function online(relayFallback: boolean) {
    const w = make({ poll: () => ({ status: "approved", daemonId: "d1", daemonToken: "mld_tok" }) });
    await w.client.pair("http://relay.test", "u1");
    await until(() => w.sockets.length === 1);
    const ws = w.sockets[0]!;
    ws.deliver({ t: "ready", daemonId: "d1", ice: { stun: ["stun:s:1"], relayFallback } });
    return { ...w, ws };
  }
  test("an arriving page gets nothing until it sends an offer; the offer creates a WebRTC peer with the service's ICE settings", async () => {
    const { client, ws, attached, rtcs } = await online(false);
    ws.deliver({ t: "peer", peer: "p1", user: { id: "gh", login: "ana" } });
    expect(attached).toHaveLength(0);
    expect(rtcs).toHaveLength(0);
    ws.deliver({ t: "signal", peer: "p1", data: { kind: "offer", sdp: "x" } });
    expect(rtcs).toHaveLength(1);
    expect(rtcs[0]!.deps.ice.stun).toEqual(["stun:s:1"]);
    expect(rtcs[0]!.signals).toEqual([{ kind: "offer", sdp: "x" }]);
    ws.deliver({ t: "signal", peer: "p1", data: { kind: "candidate", candidate: null } });
    expect(rtcs).toHaveLength(1);
    expect(rtcs[0]!.signals).toHaveLength(2);
    await client.disconnect(false);
  });
  test("what the peer signals goes back to that page; when its channel opens the socket is attached as the paired account", async () => {
    const { client, ws, attached, rtcs } = await online(false);
    ws.deliver({ t: "peer", peer: "p1", user: { id: "gh", login: "ana" } });
    ws.deliver({ t: "signal", peer: "p1", data: { kind: "offer", sdp: "x" } });
    rtcs[0]!.deps.signal({ kind: "answer", sdp: "y" });
    expect(ws.sent.at(-1)).toEqual({ t: "signal", peer: "p1", data: { kind: "answer", sdp: "y" } });
    rtcs[0]!.deps.attach(new PeerSocket(() => {}, () => {}));
    expect(attached).toHaveLength(1);
    expect(attached[0]!.user.id).toBe("u1");
    await client.disconnect(false);
  });
  test("no traffic passes through the service for a page on WebRTC, nor when the service does not relay", async () => {
    const off = await online(false);
    off.ws.deliver({ t: "peer", peer: "p1", user: { id: "gh", login: "ana" } });
    off.ws.deliver({ t: "frame", peer: "p1", data: "{}" });
    expect(off.attached).toHaveLength(0);
    await off.client.disconnect(false);
    const on = await online(true);
    on.ws.deliver({ t: "peer", peer: "p1", user: { id: "gh", login: "ana" } });
    on.ws.deliver({ t: "signal", peer: "p1", data: { kind: "offer", sdp: "x" } });
    on.ws.deliver({ t: "frame", peer: "p1", data: "{}" });
    expect(on.attached).toHaveLength(0); // it chose WebRTC: frames are not accepted for it
    await on.client.disconnect(false);
  });
  test("the page closing its signalling connection does not end an open channel, but ends one still being set up", async () => {
    const { client, ws, rtcs } = await online(false);
    ws.deliver({ t: "peer", peer: "p1", user: { id: "gh", login: "ana" } });
    ws.deliver({ t: "signal", peer: "p1", data: { kind: "offer", sdp: "x" } });
    rtcs[0]!.connected = true;
    ws.deliver({ t: "peer_gone", peer: "p1" });
    expect(rtcs[0]!.ended).toBe(false);
    ws.deliver({ t: "peer", peer: "p2", user: { id: "gh", login: "ana" } });
    ws.deliver({ t: "signal", peer: "p2", data: { kind: "offer", sdp: "x" } });
    ws.deliver({ t: "peer_gone", peer: "p2" });
    expect(rtcs[1]!.ended).toBe(true);
    await client.disconnect(false);
    expect(rtcs[0]!.ended).toBe(true); // disconnecting the daemon ends every connection
  });
});
