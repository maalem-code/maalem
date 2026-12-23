import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { chunkMessage } from "@maalem/protocol";
import { RtcSocket, type DataChannelLike, type PeerConnectionLike } from "./rtcsocket";
import type { RawSocket } from "./relaysocket";

class Raw implements RawSocket {
  readyState = 0;
  onopen: (() => void) | null = null;
  onclose: ((e: { code: number }) => void) | null = null;
  onmessage: ((m: { data: unknown }) => void) | null = null;
  sent: Record<string, unknown>[] = [];
  closed = false;
  send(d: string) { this.sent.push(JSON.parse(d)); }
  close() { this.closed = true; }
  open() { this.readyState = 1; this.onopen?.(); }
  deliver(m: unknown) { this.onmessage?.({ data: JSON.stringify(m) }); }
}
class Dc implements DataChannelLike {
  readyState = "connecting";
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  sent: string[] = [];
  closed = false;
  send(d: string) { this.sent.push(d); }
  close() { this.closed = true; }
}
class Pc implements PeerConnectionLike {
  connectionState = "new";
  onicecandidate: PeerConnectionLike["onicecandidate"] = null;
  onconnectionstatechange: (() => void) | null = null;
  localDescription: { sdp: string } | null = null;
  dc = new Dc();
  remote?: string;
  candidates: unknown[] = [];
  closed = false;
  constructor(public cfg: unknown) {}
  createDataChannel() { return this.dc; }
  async createOffer() { return { type: "offer", sdp: "OFFER" }; }
  async setLocalDescription(d: { sdp?: string }) { this.localDescription = { sdp: d.sdp! }; }
  async setRemoteDescription(d: { sdp: string }) { this.remote = d.sdp; }
  async addIceCandidate(c: unknown) { this.candidates.push(c); }
  close() { this.closed = true; }
}

function make(ice: object = { stun: ["stun:s:1"], relayFallback: false }, openTimeoutMs = 20_000) {
  const raws: Raw[] = [];
  let pc!: Pc;
  const s = new RtcSocket("wss://relay.test/app/ws", "d1", { makeRaw: () => { const r = new Raw(); raws.push(r); return r; }, makePc: (cfg) => (pc = new Pc(cfg)), openTimeoutMs });
  const got: unknown[] = [];
  const closes: number[] = [];
  let opened = 0;
  s.onopen = () => void opened++;
  s.onmessage = (m) => void got.push(m.data);
  s.onclose = (e) => void closes.push(e.code);
  const raw = raws[0]!;
  raw.open();
  raw.deliver({ t: "me", user: { id: "u", login: "ana" }, ice });
  return { s, raw, raws, pc: () => pc, got, closes, opened: () => opened };
}
const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => void vi.useRealTimers());
afterEach(() => void vi.useRealTimers());

describe("RtcSocket", () => {
  test("asks the service for the daemon, then offers over a data channel with the service's ICE servers; nothing is open yet", async () => {
    const { s, raw, pc } = make({ stun: ["stun:s:1"], turn: [{ urls: ["turn:t:3478"], username: "u", credential: "c" }], relayFallback: false });
    expect(raw.sent[0]).toEqual({ t: "connect", daemon: "d1" });
    raw.deliver({ t: "connected", daemon: "d1", peer: "p" });
    await flush();
    expect(pc().cfg).toEqual({ iceServers: [{ urls: ["stun:s:1"] }, { urls: ["turn:t:3478"], username: "u", credential: "c" }] });
    expect(raw.sent.at(-1)).toEqual({ t: "signal", daemon: "d1", data: { kind: "offer", sdp: "OFFER" } });
    expect(s.readyState).toBe(0);
  });
  test("local candidates go out through the service; remote ones wait for the answer", async () => {
    const { raw, pc } = make();
    raw.deliver({ t: "connected", daemon: "d1", peer: "p" });
    await flush();
    pc().onicecandidate?.({ candidate: { candidate: "candidate:1", sdpMid: "0", sdpMLineIndex: 0 } });
    pc().onicecandidate?.({ candidate: null });
    expect(raw.sent.at(-2)).toEqual({ t: "signal", daemon: "d1", data: { kind: "candidate", candidate: { candidate: "candidate:1", sdpMid: "0", sdpMLineIndex: 0 } } });
    expect(raw.sent.at(-1)).toEqual({ t: "signal", daemon: "d1", data: { kind: "candidate", candidate: null } });
    raw.deliver({ t: "signal", daemon: "d1", data: { kind: "candidate", candidate: { candidate: "candidate:9", sdpMid: "0", sdpMLineIndex: 0 } } });
    await flush();
    expect(pc().candidates).toHaveLength(0);
    raw.deliver({ t: "signal", daemon: "d1", data: { kind: "answer", sdp: "ANSWER" } });
    await flush();
    expect(pc().remote).toBe("ANSWER");
    expect(pc().candidates).toHaveLength(1);
  });
  test("once the channel opens the socket is open and the service connection is let go", async () => {
    const { s, raw, pc, opened } = make();
    raw.deliver({ t: "connected", daemon: "d1", peer: "p" });
    await flush();
    pc().dc.onopen?.();
    expect(s.readyState).toBe(1);
    expect(opened()).toBe(1);
    expect(raw.closed).toBe(true);
  });
  async function open() {
    const t = make();
    t.raw.deliver({ t: "connected", daemon: "d1", peer: "p" });
    await flush();
    t.pc().dc.onopen?.();
    return t;
  }
  test("messages are cut into pieces on the way out and put together on the way in, nothing goes through the service", async () => {
    const { s, pc, got, raw } = await open();
    const before = raw.sent.length;
    const big = "x".repeat(40_000);
    s.send(big);
    expect(pc().dc.sent.length).toBeGreaterThan(2);
    expect(raw.sent.length).toBe(before);
    for (const piece of chunkMessage('{"t":"me"}', 1)) pc().dc.onmessage?.({ data: piece });
    for (const piece of chunkMessage(big, 2)) pc().dc.onmessage?.({ data: piece });
    pc().dc.onmessage?.({ data: new ArrayBuffer(4) }); // not text: ignored
    expect(got).toEqual(['{"t":"me"}', big]);
  });
  test("the daemon's close message carries the close code; a lost channel is 1006", async () => {
    const a = await open();
    a.pc().dc.onmessage?.({ data: "!close:4401:revoked" });
    expect(a.closes).toEqual([4401]);
    const b = await open();
    b.pc().dc.onclose?.();
    expect(b.closes).toEqual([1006]);
    const c = await open();
    c.pc().connectionState = "failed";
    c.pc().onconnectionstatechange?.();
    expect(c.closes).toEqual([1006]);
  });
  test("the daemon being offline ends the attempt before any channel exists", () => {
    const { raw, closes, s } = make();
    raw.deliver({ t: "daemon_offline", daemon: "d1" });
    expect(closes).toEqual([4404]);
    expect(s.readyState).toBe(3);
  });
  test("no direct path in time: fail when the service does not relay", async () => {
    vi.useFakeTimers();
    const { closes, raw } = make({ stun: [], relayFallback: false }, 1000);
    raw.deliver({ t: "connected", daemon: "d1", peer: "p" });
    await vi.advanceTimersByTimeAsync(1100);
    expect(closes).toEqual([4408]);
  });
  test("no direct path in time: relayed frames when the service allows them", async () => {
    vi.useFakeTimers();
    const { s, raws, closes, opened } = make({ stun: [], relayFallback: true }, 1000);
    raws[0]!.deliver({ t: "connected", daemon: "d1", peer: "p" });
    await vi.advanceTimersByTimeAsync(1100);
    expect(raws).toHaveLength(2);
    expect(closes).toEqual([]);
    raws[1]!.open();
    raws[1]!.deliver({ t: "connected", daemon: "d1", peer: "p" });
    expect(opened()).toBe(1);
    s.send("hi");
    expect(raws[1]!.sent.at(-1)).toEqual({ t: "frame", daemon: "d1", data: "hi" });
  });
  test("close tears everything down without reporting", async () => {
    const { s, pc, closes, raw } = await open();
    s.close();
    expect(pc().dc.closed && pc().closed).toBe(true);
    expect(raw.closed).toBe(true);
    expect(closes).toEqual([]);
  });
});

describe("route", () => {
  test("unknown before the channel opens, read from the peer connection's stats once it has", async () => {
    const { s, raw, pc } = make();
    raw.deliver({ t: "connected", daemon: "d1", peer: "p" });
    await flush();
    expect(await s.route()).toBeUndefined();
    (pc() as unknown as { getStats: PeerConnectionLike["getStats"] }).getStats = async () => ({
      forEach: (cb) => [
        { type: "local-candidate", id: "l", candidateType: "host" },
        { type: "remote-candidate", id: "r", candidateType: "srflx" },
        { type: "candidate-pair", id: "p", localCandidateId: "l", remoteCandidateId: "r", nominated: true, state: "succeeded" },
      ].forEach(cb),
    });
    pc().dc.onopen?.();
    expect(await s.route()).toEqual({ kind: "internet", via: "direct", secure: true, candidates: { local: "host", remote: "srflx" } });
  });
});
