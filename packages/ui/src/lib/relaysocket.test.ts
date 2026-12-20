import { describe, expect, test } from "vitest";
import { RelaySocket, type RawSocket } from "./relaysocket";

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
function make() {
  let raw!: Raw;
  const s = new RelaySocket("wss://relay.test/app/ws", "d1", () => (raw = new Raw()));
  const got: unknown[] = [];
  const closes: number[] = [];
  let opened = 0;
  s.onopen = () => void opened++;
  s.onmessage = (m) => void got.push(m.data);
  s.onclose = (e) => void closes.push(e.code);
  return { s, raw, got, closes, opened: () => opened };
}

describe("RelaySocket", () => {
  test("asks for the daemon when the socket opens, and is open only once the daemon accepted", () => {
    const { s, raw, opened } = make();
    raw.open();
    expect(raw.sent).toEqual([{ t: "connect", daemon: "d1" }]);
    expect(s.readyState).toBe(0);
    s.send("early"); // not open yet: dropped
    expect(raw.sent).toHaveLength(1);
    raw.deliver({ t: "connected", daemon: "d1", peer: "p" });
    expect(s.readyState).toBe(1);
    expect(opened()).toBe(1);
  });
  test("messages go out and come in as frames of this daemon", () => {
    const { s, raw, got } = make();
    raw.open();
    raw.deliver({ t: "connected", daemon: "d1", peer: "p" });
    s.send('{"t":"hello"}');
    expect(raw.sent.at(-1)).toEqual({ t: "frame", daemon: "d1", data: '{"t":"hello"}' });
    raw.deliver({ t: "frame", daemon: "d1", data: '{"t":"me"}' });
    raw.deliver({ t: "frame", daemon: "other", data: "x" });
    expect(got).toEqual(['{"t":"me"}']);
  });
  test("answers the service's ping", () => {
    const { raw } = make();
    raw.open();
    raw.deliver({ t: "ping" });
    expect(raw.sent.at(-1)).toEqual({ t: "pong" });
  });
  test("daemon offline or refused: closed with a code, once", () => {
    const a = make();
    a.raw.open();
    a.raw.deliver({ t: "daemon_offline", daemon: "d1" });
    expect(a.closes).toEqual([4404]);
    expect(a.raw.closed).toBe(true);
    expect(a.s.readyState).toBe(3);
    a.raw.onclose?.({ code: 1006 });
    expect(a.closes).toEqual([4404]);
    const b = make();
    b.raw.open();
    b.raw.deliver({ t: "connected", daemon: "d1", peer: "p" });
    b.raw.deliver({ t: "peer_closed", daemon: "d1", reason: "revoked" });
    expect(b.closes).toEqual([4401]);
  });
  test("the service connection dropping closes the socket with its code", () => {
    const { raw, closes } = make();
    raw.open();
    raw.onclose?.({ code: 1006 });
    expect(closes).toEqual([1006]);
  });
  test("close says goodbye when open and is silent after", () => {
    const { s, raw, closes } = make();
    raw.open();
    raw.deliver({ t: "connected", daemon: "d1", peer: "p" });
    s.close();
    expect(raw.sent.at(-1)).toEqual({ t: "leave", daemon: "d1" });
    expect(raw.closed).toBe(true);
    s.send("after");
    expect(raw.sent.filter((m) => m.t === "frame")).toEqual([]);
    expect(closes).toEqual([]); // a close we asked for is not reported
  });
  test("garbage from the service is ignored", () => {
    const { s, raw } = make();
    raw.open();
    raw.onmessage?.({ data: "not json" });
    expect(s.readyState).toBe(0);
  });
});
