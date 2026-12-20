import { describe, expect, test } from "bun:test";
import { Reassembler, RTC_CHANNEL, chunkMessage, type RtcSignal } from "@maalem/protocol";
import { RTCPeerConnection } from "werift";
import { DaemonRtcPeer } from "./rtc-peer.js";
import type { PeerSocket } from "./peer-socket.js";

const until = async (pred: () => boolean, ms = 10_000) => {
  const end = Date.now() + ms;
  while (!pred()) {
    if (Date.now() > end) throw new Error("timeout");
    await new Promise((r) => setTimeout(r, 20));
  }
};

/** A page, as a browser would be: it offers, opens the channel and trickles its candidates. Real WebRTC on loopback, no STUN. */
async function page(peer: () => DaemonRtcPeer | undefined) {
  const pc = new RTCPeerConnection({ iceServers: [] });
  const fromDaemon: RtcSignal[] = [];
  const got: string[] = [];
  const re = new Reassembler();
  const dc = pc.createDataChannel(RTC_CHANNEL);
  dc.onMessage.subscribe((d) => {
    const whole = re.push(String(d));
    if (whole !== undefined) got.push(whole);
  });
  const toDaemon = (m: RtcSignal) => void peer()?.signal(m);
  pc.onIceCandidate.subscribe((c) => toDaemon({ kind: "candidate", candidate: c ? { candidate: c.candidate, sdpMid: c.sdpMid ?? null, sdpMLineIndex: c.sdpMLineIndex ?? null } : null }));
  return {
    pc, dc, got, fromDaemon,
    async offer() {
      await pc.setLocalDescription(await pc.createOffer());
      toDaemon({ kind: "offer", sdp: pc.localDescription!.sdp });
    },
    async receive(m: RtcSignal) {
      if (m.kind === "answer") await pc.setRemoteDescription({ type: "answer", sdp: m.sdp });
      else if (m.kind === "candidate" && m.candidate) await pc.addIceCandidate({ candidate: m.candidate.candidate, sdpMid: m.candidate.sdpMid ?? undefined, sdpMLineIndex: m.candidate.sdpMLineIndex ?? undefined });
    },
  };
}

function setup() {
  const attached: PeerSocket[] = [];
  let closed = 0;
  let daemon: DaemonRtcPeer | undefined;
  const pageP = page(() => daemon);
  let p!: Awaited<typeof pageP>;
  const ready = pageP.then((x) => {
    p = x;
    daemon = new DaemonRtcPeer({ ice: { stun: [], relayFallback: false }, signal: (m) => void p.receive(m), attach: (s) => void attached.push(s), closed: () => void closed++ });
  });
  return { ready, attached, closed: () => closed, daemon: () => daemon!, page: () => p };
}

describe("DaemonRtcPeer (real WebRTC on loopback)", () => {
  test("the page offers, the daemon answers, the channel opens and a socket is attached", async () => {
    const t = setup();
    await t.ready;
    await t.page().offer();
    await until(() => t.attached.length === 1);
    expect(t.daemon().connected).toBe(true);
    t.daemon().end();
  });
  test("messages go both ways, small and large (reassembled), unicode intact", async () => {
    const t = setup();
    await t.ready;
    await t.page().offer();
    await until(() => t.attached.length === 1);
    const sock = t.attached[0]!;
    const inbound: string[] = [];
    sock.on("message", (b: Buffer) => inbound.push(String(b)));
    for (const piece of chunkMessage('{"t":"ping"}', 1)) t.page().dc.send(piece);
    const big = "é€😀 diff line\n".repeat(30_000);
    for (const piece of chunkMessage(big, 2)) t.page().dc.send(piece);
    await until(() => inbound.length === 2);
    expect(inbound[0]).toBe('{"t":"ping"}');
    expect(inbound[1]).toBe(big);
    sock.send('{"t":"me"}');
    sock.send(big);
    await until(() => t.page().got.length === 2);
    expect(t.page().got).toEqual(['{"t":"me"}', big]);
    t.daemon().end();
  });
  test("the daemon closing the socket tells the page why, then ends the connection", async () => {
    const t = setup();
    await t.ready;
    await t.page().offer();
    await until(() => t.attached.length === 1);
    const control: string[] = [];
    t.page().dc.onMessage.subscribe((d) => String(d).startsWith("!close:") && control.push(String(d)));
    t.attached[0]!.close(4401, "revoked");
    await until(() => control.length === 1);
    expect(control[0]).toBe("!close:4401:revoked");
    await until(() => t.closed() === 1);
  });
  test("the page leaving closes the daemon's socket", async () => {
    const t = setup();
    await t.ready;
    await t.page().offer();
    await until(() => t.attached.length === 1);
    let closedSock = false;
    t.attached[0]!.on("close", () => (closedSock = true));
    t.page().dc.close();
    await until(() => closedSock);
    await until(() => t.closed() === 1);
  });
  test("candidates that arrive before the offer are kept, garbage is ignored", async () => {
    const t = setup();
    await t.ready;
    await t.daemon().signal({ kind: "evil" });
    await t.daemon().signal("nonsense");
    await t.daemon().signal({ kind: "candidate", candidate: { candidate: "candidate:1 1 udp 2130706431 127.0.0.1 9 typ host", sdpMid: "0", sdpMLineIndex: 0 } });
    await t.page().offer();
    await until(() => t.attached.length === 1);
    t.daemon().end();
  });
  test("a second channel with another name does not get a socket", async () => {
    const t = setup();
    await t.ready;
    t.page().pc.createDataChannel("not-maalem");
    await t.page().offer();
    await until(() => t.attached.length === 1);
    await new Promise((r) => setTimeout(r, 800));
    expect(t.attached).toHaveLength(1);
    t.daemon().end();
  });
});
