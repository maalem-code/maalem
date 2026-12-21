import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { PeerSocket } from "./peer-socket.js";
import { DaemonRtcPeer, type RtcPeerDeps } from "./rtc-peer.js";
import type { IceConfig, PairPolled, PairStarted, RelayLinkStatus, RelayToDaemon, RtcSignal, UserInfo, WorkspaceBrief } from "@maalem/protocol";

export { PeerSocket } from "./peer-socket.js";
export type RelayStatus = RelayLinkStatus;

interface Saved {
  url: string;
  token: string;
  daemonId: string;
  /** The local account that a person arriving through the service acts as: the one who paired the daemon. */
  asUserId: string;
}

/** The part of a WebSocket the client uses (the global one fits). */
export interface RelayWs {
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: ((e: unknown) => void) | null;
  onmessage: ((e: { data: unknown }) => void) | null;
  onclose: ((e: { code: number; reason?: string }) => void) | null;
  onerror: ((e: unknown) => void) | null;
}

export interface RelayClientDeps {
  dataDir: string;
  /** Shown to the person in their list of daemons. */
  name: string;
  version: string;
  workspaces(): WorkspaceBrief[];
  /** The local account with this id, if it exists and is not revoked. */
  accountFor(userId: string): UserInfo | undefined;
  /** Hand a page's socket to the daemon's connection handler, acting as `user`. */
  attach(sock: PeerSocket, user: UserInfo): void;
  onStatus(s: RelayStatus): void;
  fetch?: typeof fetch;
  makeSocket?(url: string, headers: Record<string, string>): RelayWs;
  /** Makes the WebRTC end for a page (the daemon's own by default; tests hand in a fake). */
  makeRtc?(d: RtcPeerDeps): RtcLike;
  /** Time constants; tests make them small. */
  pollMs?: number;
  retryMinMs?: number;
  retryMaxMs?: number;
  briefsMs?: number;
}

const FILE = "relay.json";

/** What the client needs from a WebRTC peer. */
export interface RtcLike {
  signal(raw: unknown): Promise<void>;
  end(): void;
  readonly connected: boolean;
}
interface Link {
  user: UserInfo;
  rtc?: RtcLike;
  /** The socket the daemon serves this page on: over the data channel, or relayed frames. */
  sock?: PeerSocket;
}

/**
 * The daemon's side of the hosted service: attaches the daemon to an account (device pairing), keeps an outbound connection open
 * (no port to open on this machine), publishes the sessions' summaries, and gives the daemon a socket for each page that connects.
 * Everything stays off until someone with admin rights pairs it.
 */
export class RelayClient {
  private saved: Saved | undefined;
  private ws: RelayWs | undefined;
  /** Each page that asked to connect: how it is served (a WebRTC peer, or relayed frames when the service allows them). */
  private peers = new Map<string, Link>();
  private ice: IceConfig = { stun: [], relayFallback: false };
  private retry = 0;
  private stopped = true;
  private timers = new Set<ReturnType<typeof setTimeout>>();
  private briefTimer: ReturnType<typeof setInterval> | undefined;
  private lastBriefs = "";
  private pairing: { cancelled: boolean } | undefined;
  status: RelayStatus = { state: "off" };

  constructor(private readonly d: RelayClientDeps) {
    this.saved = this.load();
  }

  private file = () => path.join(this.d.dataDir, FILE);
  private load(): Saved | undefined {
    try {
      const j = JSON.parse(readFileSync(this.file(), "utf8")) as Partial<Saved>;
      return j.url && j.token && j.daemonId && j.asUserId ? (j as Saved) : undefined;
    } catch {
      return undefined;
    }
  }
  private persist(s: Saved | undefined) {
    this.saved = s;
    mkdirSync(this.d.dataDir, { recursive: true });
    if (!s) return void (existsSync(this.file()) && writeFileSync(this.file(), "{}", { mode: 0o600 }));
    writeFileSync(this.file(), JSON.stringify(s), { mode: 0o600 });
    chmodSync(this.file(), 0o600);
  }
  private set(s: RelayStatus) {
    this.status = s;
    this.d.onStatus(s);
  }
  private later(fn: () => void, ms: number) {
    const t = setTimeout(() => { this.timers.delete(t); fn(); }, ms);
    this.timers.add(t);
  }

  /** At daemon start: reconnect if the daemon was paired. */
  start(): void {
    if (!this.saved) return;
    this.stopped = false;
    this.connect();
  }

  /** Attaches this daemon to an account. Returns what the person must open; the approval is awaited in the background. */
  async pair(url: string, asUserId: string): Promise<{ code: string; verifyUrl: string }> {
    if (!/^https?:\/\//.test(url)) throw new Error("the service address must start with https:// (or http:// for a local test)");
    const base = url.replace(/\/+$/, "");
    await this.disconnect(false);
    const f = this.d.fetch ?? fetch;
    const res = await f(`${base}/api/pair`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: this.d.name }) });
    if (!res.ok) throw new Error(`the service refused the pairing (${res.status})`);
    const started = (await res.json()) as PairStarted;
    const token = { cancelled: false };
    this.pairing = token;
    this.set({ state: "pairing", code: started.code, verifyUrl: started.verifyUrl, expiresAt: Date.now() + started.expiresInSeconds * 1000 });
    const poll = async () => {
      if (token.cancelled) return;
      try {
        const r = await f(`${base}/api/pair/poll`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: started.code, deviceSecret: started.deviceSecret }) });
        const p = (await r.json()) as PairPolled;
        if (token.cancelled) return;
        if (p.status === "approved") {
          this.pairing = undefined;
          this.persist({ url: base, token: p.daemonToken, daemonId: p.daemonId, asUserId });
          this.stopped = false;
          this.retry = 0;
          return this.connect();
        }
        if (p.status === "expired") {
          this.pairing = undefined;
          return this.set({ state: "error", message: "the pairing code expired or was refused: start again", url: base });
        }
      } catch {
        /* the service is unreachable for a moment: keep asking until the code expires */
      }
      this.later(poll, this.d.pollMs ?? 3000);
    };
    this.later(poll, this.d.pollMs ?? 3000);
    return { code: started.code, verifyUrl: started.verifyUrl };
  }

  /** Stops, closes every page's connection, and (by default) forgets the account. */
  async disconnect(forget = true): Promise<void> {
    this.stopped = true;
    if (this.pairing) this.pairing.cancelled = true;
    this.pairing = undefined;
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
    if (this.briefTimer) clearInterval(this.briefTimer);
    this.briefTimer = undefined;
    this.dropAll();
    const ws = this.ws;
    this.ws = undefined;
    ws?.close(1000, "disconnected");
    if (forget) this.persist(undefined);
    this.set({ state: "off" });
  }

  /** Called when the workspaces changed; a no-op when the list did not. */
  refreshWorkspaces(): void {
    if (this.status.state !== "online" || !this.ws) return;
    const list = this.d.workspaces();
    const key = JSON.stringify(list);
    if (key === this.lastBriefs) return;
    this.lastBriefs = key;
    this.send({ t: "workspaces", list });
  }

  private send(m: unknown) {
    try {
      this.ws?.send(JSON.stringify(m));
    } catch {
      /* the socket is closing: the reconnect resends everything */
    }
  }

  private connect(): void {
    const s = this.saved;
    if (!s || this.stopped) return;
    this.set({ state: "connecting", url: s.url });
    const url = `${s.url.replace(/^http/, "ws")}/daemon/ws`;
    let ws: RelayWs;
    try {
      ws = this.d.makeSocket ? this.d.makeSocket(url, { authorization: `Bearer ${s.token}` }) : (new WebSocket(url, { headers: { authorization: `Bearer ${s.token}` } } as never) as unknown as RelayWs);
    } catch (e) {
      this.set({ state: "error", message: e instanceof Error ? e.message : String(e), url: s.url });
      return this.reconnect();
    }
    this.ws = ws;
    ws.onmessage = (e) => this.onMessage(ws, e.data);
    ws.onerror = () => {};
    ws.onclose = (e) => {
      if (this.ws !== ws) return;
      this.ws = undefined;
      if (this.briefTimer) clearInterval(this.briefTimer);
      this.briefTimer = undefined;
      this.dropAll();
      if (this.stopped) return;
      if (e.code === 4001 || e.code === 4003) {
        // removed from the account on the service: nothing to reconnect to
        this.persist(undefined);
        this.stopped = true;
        return this.set({ state: "error", message: "this daemon was removed from the account", url: s.url });
      }
      this.set({ state: "connecting", url: s.url });
      this.reconnect();
    };
  }

  private reconnect() {
    const wait = Math.min(this.d.retryMaxMs ?? 30_000, (this.d.retryMinMs ?? 1000) * 2 ** Math.min(this.retry++, 10));
    this.later(() => this.connect(), wait);
  }

  private onMessage(ws: RelayWs, raw: unknown) {
    let m: RelayToDaemon;
    try {
      m = JSON.parse(String(raw)) as RelayToDaemon;
    } catch {
      return;
    }
    switch (m.t) {
      case "ready":
        this.retry = 0;
        this.ice = m.ice;
        this.lastBriefs = JSON.stringify(this.d.workspaces());
        this.send({ t: "hello", name: this.d.name, version: this.d.version, workspaces: this.d.workspaces() });
        this.set({ state: "online", url: this.saved?.url ?? "" });
        this.briefTimer = setInterval(() => this.refreshWorkspaces(), this.d.briefsMs ?? 5000);
        break;
      case "ping":
        this.send({ t: "pong" });
        break;
      case "peer": {
        const user = this.saved && this.d.accountFor(this.saved.asUserId);
        if (!user) return void this.send({ t: "peer_close", peer: m.peer, reason: "the account this daemon acts as no longer exists" });
        this.drop(m.peer);
        // nothing is attached yet: the page either sends an offer (WebRTC, the normal way) or, if the service allows it, relayed frames
        this.peers.set(m.peer, { user });
        break;
      }
      case "signal": {
        const link = this.peers.get(m.peer);
        if (!link) break;
        link.rtc ??= (this.d.makeRtc ?? ((d) => new DaemonRtcPeer(d)))({
          ice: this.ice,
          signal: (data: RtcSignal) => this.send({ t: "signal", peer: m.peer, data }),
          attach: (sock) => {
            link.sock = sock;
            this.d.attach(sock, link.user);
          },
          closed: () => {
            if (this.peers.get(m.peer) === link) this.peers.delete(m.peer);
            this.send({ t: "peer_close", peer: m.peer, reason: "closed by the daemon" });
          },
        });
        void link.rtc.signal(m.data);
        break;
      }
      case "frame": {
        const link = this.peers.get(m.peer);
        if (!link) break;
        if (!link.sock && !link.rtc && this.ice.relayFallback) {
          // the page could not connect directly and the service allows relaying: serve it over frames
          link.sock = new PeerSocket(
            (data) => this.send({ t: "frame", peer: m.peer, data }),
            (_code, reason) => {
              this.peers.delete(m.peer);
              this.send({ t: "peer_close", peer: m.peer, reason: reason || "closed by the daemon" });
            },
          );
          this.d.attach(link.sock, link.user);
        }
        // frames of a page served over WebRTC are not accepted: its traffic must not come through the service
        if (link.sock && !link.rtc) link.sock.emit("message", Buffer.from(m.data));
        break;
      }
      case "peer_gone": {
        const link = this.peers.get(m.peer);
        // a page that already has its channel closed the signalling connection on purpose: the channel goes on
        if (link?.rtc?.connected) break;
        this.drop(m.peer);
        break;
      }
    }
    void ws;
  }

  private drop(peer: string): void {
    const l = this.peers.get(peer);
    if (!l) return;
    this.peers.delete(peer);
    l.rtc?.end();
    l.sock?.gone();
  }
  private dropAll(): void {
    for (const id of [...this.peers.keys()]) this.drop(id);
  }
}
