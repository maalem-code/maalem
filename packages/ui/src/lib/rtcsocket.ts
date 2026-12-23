import { Reassembler, RTC_CHANNEL, chunkMessage, rtcSignal, type IceConfig } from "@maalem/protocol";
import type { SocketLike } from "./connection.js";
import { RelaySocket, type RawSocket } from "./relaysocket.js";
import { routeFromStats, type IceStat, type Route } from "./route.js";

/** The members of a browser RTCPeerConnection / RTCDataChannel this module uses (tests hand in fakes). */
export interface DataChannelLike {
  readyState: string;
  onopen: (() => void) | null;
  onclose: (() => void) | null;
  onmessage: ((e: { data: unknown }) => void) | null;
  send(data: string): void;
  close(): void;
}
export interface PeerConnectionLike {
  connectionState: string;
  onicecandidate: ((e: { candidate: { candidate: string; sdpMid: string | null; sdpMLineIndex: number | null } | null }) => void) | null;
  onconnectionstatechange: (() => void) | null;
  createDataChannel(label: string): DataChannelLike;
  createOffer(): Promise<{ type: string; sdp?: string }>;
  setLocalDescription(d: { type: string; sdp?: string }): Promise<void>;
  setRemoteDescription(d: { type: "answer"; sdp: string }): Promise<void>;
  addIceCandidate(c: { candidate: string; sdpMid?: string | null; sdpMLineIndex?: number | null }): Promise<void>;
  localDescription: { sdp: string } | null;
  getStats?(): Promise<{ forEach(cb: (s: IceStat) => void): void }>;
  close(): void;
}

export interface RtcSocketOptions {
  makeRaw?: (url: string) => RawSocket;
  makePc?: (cfg: { iceServers: { urls: string[]; username?: string; credential?: string }[] }) => PeerConnectionLike;
  /** How long the direct connection may take to open before the service's relayed frames are used (when it allows them) or the attempt fails. */
  openTimeoutMs?: number;
}

const iceServers = (ice: IceConfig) => [
  ...(ice.stun.length ? [{ urls: ice.stun }] : []),
  ...(ice.turn ?? []).map((t) => ({ urls: t.urls, username: t.username, credential: t.credential })),
];

/**
 * A daemon seen through a direct WebRTC data channel, as the socket `Connection` expects. The hosted service is only used to introduce the
 * two ends (the signalling goes through its WebSocket, which is closed once the channel is open); every protocol message then travels on
 * the channel, encrypted between the page and the daemon. If no direct path opens in time, and only if the service allows it, it falls back
 * to relayed frames (`RelaySocket`).
 */
export class RtcSocket implements SocketLike {
  readyState = 0;
  onopen: (() => void) | null = null;
  onclose: ((e: { code: number }) => void) | null = null;
  onmessage: ((m: { data: unknown }) => void) | null = null;

  private raw: RawSocket;
  private pc?: PeerConnectionLike;
  private dc?: DataChannelLike;
  private ice: IceConfig = { stun: [], relayFallback: false };
  private remoteSet = false;
  private early: { candidate: string; sdpMid?: string | null; sdpMLineIndex?: number | null }[] = [];
  private re = new Reassembler();
  private seq = 0;
  private fallback?: RelaySocket;
  private timer?: ReturnType<typeof setTimeout>;

  constructor(private readonly url: string, private readonly daemon: string, private readonly o: RtcSocketOptions = {}) {
    this.raw = (o.makeRaw ?? ((u) => new WebSocket(u) as unknown as RawSocket))(url);
    this.raw.onopen = () => this.raw.send(JSON.stringify({ t: "connect", daemon }));
    this.raw.onclose = (e) => {
      // the signalling connection ending after the channel opened is the plan; before it, the attempt failed
      if (this.readyState === 0 && !this.fallback) this.end(e.code || 1006);
    };
    this.raw.onmessage = (m) => this.signalling(m.data);
    this.timer = setTimeout(() => this.noPath(), o.openTimeoutMs ?? 20_000);
  }

  private end(code: number) {
    if (this.readyState === 3) return;
    clearTimeout(this.timer);
    this.readyState = 3;
    try { this.dc?.close(); } catch { /* already closed */ }
    try { this.pc?.close(); } catch { /* already closed */ }
    try { this.raw.close(); } catch { /* already closed */ }
    this.onclose?.({ code });
  }

  /** No direct path in time: use relayed frames if the service allows it, otherwise fail (the connection retries). */
  private noPath() {
    if (this.readyState !== 0) return;
    if (!this.ice.relayFallback) return this.end(4408);
    try { this.dc?.close(); this.pc?.close(); } catch { /* ignore */ }
    this.raw.onclose = null;
    this.raw.close();
    const f = (this.fallback = new RelaySocket(this.url, this.daemon, this.o.makeRaw));
    f.onopen = () => { this.readyState = 1; this.onopen?.(); };
    f.onmessage = (m) => this.onmessage?.(m);
    f.onclose = (e) => { this.readyState = 3; this.onclose?.(e); };
  }

  private signalling(data: unknown) {
    let m: { t?: string; daemon?: string; ice?: IceConfig; data?: unknown; reason?: string };
    try {
      m = JSON.parse(String(data));
    } catch {
      return;
    }
    switch (m.t) {
      case "me":
        if (m.ice) this.ice = m.ice;
        break;
      case "connected":
        if (m.daemon === this.daemon) void this.start().catch(() => this.end(1006));
        break;
      case "signal": {
        const p = rtcSignal.safeParse(m.data);
        if (m.daemon === this.daemon && p.success) void this.remote(p.data).catch(() => this.end(1006));
        break;
      }
      case "ping":
        this.raw.send(JSON.stringify({ t: "pong" }));
        break;
      case "daemon_offline":
      case "peer_closed":
        if (m.daemon === this.daemon) this.end(m.t === "peer_closed" && m.reason === "revoked" ? 4401 : 4404);
        break;
    }
  }

  private async start() {
    const pc = (this.pc = (this.o.makePc ?? ((cfg) => new RTCPeerConnection(cfg) as unknown as PeerConnectionLike))({ iceServers: iceServers(this.ice) }));
    pc.onicecandidate = (e) =>
      this.raw.send(JSON.stringify({ t: "signal", daemon: this.daemon, data: { kind: "candidate", candidate: e.candidate ? { candidate: e.candidate.candidate, sdpMid: e.candidate.sdpMid, sdpMLineIndex: e.candidate.sdpMLineIndex } : null } }));
    pc.onconnectionstatechange = () => (pc.connectionState === "failed" || pc.connectionState === "closed") && this.readyState !== 3 && this.end(1006);
    const dc = (this.dc = pc.createDataChannel(RTC_CHANNEL));
    dc.onopen = () => {
      if (this.readyState !== 0) return;
      clearTimeout(this.timer);
      this.readyState = 1;
      this.raw.onclose = null;
      this.raw.close(); // the service is not needed any more
      this.onopen?.();
    };
    dc.onclose = () => this.end(1006);
    dc.onmessage = (e) => {
      if (typeof e.data !== "string") return;
      const control = /^!close:(\d{3,4}):/.exec(e.data);
      if (control) return this.end(Number(control[1]));
      const whole = this.re.push(e.data);
      if (whole !== undefined) this.onmessage?.({ data: whole });
    };
    await pc.setLocalDescription(await pc.createOffer());
    this.raw.send(JSON.stringify({ t: "signal", daemon: this.daemon, data: { kind: "offer", sdp: pc.localDescription!.sdp } }));
  }

  private async remote(s: ReturnType<typeof rtcSignal.parse>) {
    const pc = this.pc;
    if (!pc) return;
    if (s.kind === "answer") {
      await pc.setRemoteDescription({ type: "answer", sdp: s.sdp });
      this.remoteSet = true;
      for (const c of this.early.splice(0)) await pc.addIceCandidate(c);
    } else if (s.kind === "candidate" && s.candidate) {
      if (this.remoteSet) await pc.addIceCandidate(s.candidate);
      else this.early.push(s.candidate);
    }
  }

  send(data: string): void {
    if (this.fallback) return this.fallback.send(data);
    if (this.readyState !== 1 || !this.dc) return;
    for (const piece of chunkMessage(data, ++this.seq)) this.dc.send(piece);
  }

  /** The path the traffic takes now: frames relayed by the hosted service, or whatever WebRTC settled on (undefined until known). */
  async route(): Promise<Route | undefined> {
    if (this.fallback) return { kind: "relay", via: "frames", secure: true };
    if (this.readyState !== 1 || !this.pc?.getStats) return undefined;
    const stats: IceStat[] = [];
    await this.pc.getStats().then((r) => r.forEach((s) => stats.push(s)), () => undefined);
    return routeFromStats(stats);
  }

  close(): void {
    if (this.readyState === 3) return;
    clearTimeout(this.timer);
    this.fallback?.close();
    try { this.dc?.close(); } catch { /* ignore */ }
    try { this.pc?.close(); } catch { /* ignore */ }
    try { this.raw.close(); } catch { /* ignore */ }
    this.readyState = 3;
  }
}
