import { Reassembler, RTC_CHANNEL, chunkMessage, rtcSignal, type IceConfig, type RtcSignal } from "@maalem/protocol";
import { RTCPeerConnection, type RTCDataChannel } from "werift";
import { PeerSocket } from "./peer-socket.js";

/** The daemon's end of the direct connection with one page: answers its offer, then serves the page over the data channel. */
export interface RtcPeerDeps {
  ice: IceConfig;
  /** `relay` only uses TURN candidates (tests that must prove the TURN path); the default tries every path. */
  policy?: "all" | "relay";
  /** Send a signalling message to the page (through the service, which only forwards it). */
  signal(data: RtcSignal): void;
  /** The channel is open: hand the page's socket to the daemon's connection handler. */
  attach(sock: PeerSocket): void;
  /** The connection ended before or after it opened. */
  closed(): void;
}

const iceServers = (ice: IceConfig) => [
  ...(ice.stun.length ? [{ urls: ice.stun }] : []),
  ...(ice.turn ?? []).map((t) => ({ urls: t.urls, username: t.username, credential: t.credential })),
];

/** How long a connection may take to open before it is given up (ICE with a slow TURN can take a while). */
export const RTC_OPEN_TIMEOUT_MS = 30_000;

export class DaemonRtcPeer {
  private pc: RTCPeerConnection;
  private open = false;
  private ended = false;
  private remoteSet = false;
  private early: RtcSignal[] = [];
  private timer: ReturnType<typeof setTimeout>;
  private seq = 0;

  constructor(private readonly d: RtcPeerDeps) {
    this.pc = new RTCPeerConnection({ iceServers: iceServers(d.ice), ...(d.policy ? { iceTransportPolicy: d.policy } : {}) });
    this.pc.onIceCandidate.subscribe((c) => d.signal({ kind: "candidate", candidate: c ? { candidate: c.candidate, sdpMid: c.sdpMid ?? null, sdpMLineIndex: c.sdpMLineIndex ?? null } : null }));
    this.pc.onDataChannel.subscribe((ch) => (ch.label === RTC_CHANNEL ? this.serve(ch) : ch.close()));
    this.pc.connectionStateChange.subscribe((s) => (s === "failed" || s === "closed" || s === "disconnected") && this.end());
    this.timer = setTimeout(() => !this.open && this.end(), RTC_OPEN_TIMEOUT_MS);
  }

  /** Whether the page already talks to the daemon over the channel (signalling is then no longer needed). */
  get connected(): boolean {
    return this.open;
  }

  /** A signalling message from the page. Anything malformed is ignored. */
  async signal(raw: unknown): Promise<void> {
    const parsed = rtcSignal.safeParse(raw);
    if (!parsed.success || this.ended) return;
    const m = parsed.data;
    try {
      if (m.kind === "offer") {
        await this.pc.setRemoteDescription({ type: "offer", sdp: m.sdp });
        this.remoteSet = true;
        const answer = await this.pc.createAnswer();
        await this.pc.setLocalDescription(answer);
        this.d.signal({ kind: "answer", sdp: this.pc.localDescription!.sdp });
        for (const c of this.early.splice(0)) await this.signal(c);
      } else if (m.kind === "candidate") {
        // candidates can arrive before the offer: keep them until there is a remote description
        if (!this.remoteSet) return void this.early.push(m);
        if (m.candidate) await this.pc.addIceCandidate({ candidate: m.candidate.candidate, sdpMid: m.candidate.sdpMid ?? undefined, sdpMLineIndex: m.candidate.sdpMLineIndex ?? undefined });
      }
    } catch (e) {
      console.warn(`maalem: WebRTC signalling failed: ${e instanceof Error ? e.message : e}`);
      this.end();
    }
  }

  private serve(ch: RTCDataChannel) {
    const asPage = new Reassembler();
    const sock = new PeerSocket(
      (text) => {
        for (const piece of chunkMessage(text, ++this.seq)) {
          try {
            ch.send(piece);
          } catch {
            return;
          }
        }
      },
      (code, reason) => {
        // the page learns why through a control message (a channel close carries no code)
        try {
          ch.send(`!close:${code}:${reason}`);
        } catch {
          /* already closed */
        }
        setTimeout(() => this.end(), 200);
      },
    );
    ch.onMessage.subscribe((data) => {
      const text = typeof data === "string" ? data : Buffer.from(data).toString("utf8");
      const whole = asPage.push(text);
      if (whole !== undefined) sock.emit("message", Buffer.from(whole));
    });
    ch.stateChanged.subscribe((s) => {
      if (s === "closed" || s === "closing") {
        sock.gone();
        this.end();
      }
    });
    const opened = () => {
      if (this.open || this.ended) return;
      this.open = true;
      clearTimeout(this.timer);
      this.d.attach(sock);
    };
    if (ch.readyState === "open") opened();
    else ch.stateChanged.subscribe((s) => s === "open" && opened());
  }

  end(): void {
    if (this.ended) return;
    this.ended = true;
    clearTimeout(this.timer);
    void this.pc.close().catch(() => {});
    this.d.closed();
  }
}
