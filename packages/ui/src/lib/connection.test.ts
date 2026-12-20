import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { Connection, type SocketLike } from "./connection";
import { judgeBuild, shouldReloadForProtocol } from "./buildcheck";

class FakeSocket implements SocketLike {
  static all: FakeSocket[] = [];
  readyState = 0;
  onopen: (() => void) | null = null;
  onclose: ((e: { code: number }) => void) | null = null;
  onmessage: ((m: { data: unknown }) => void) | null = null;
  sent: string[] = [];
  closed = false;
  constructor(public url: string) {
    FakeSocket.all.push(this);
  }
  send(d: string) {
    this.sent.push(d);
  }
  close() {
    this.closed = true;
    this.readyState = 3;
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  say(m: unknown) {
    this.onmessage?.({ data: typeof m === "string" ? m : JSON.stringify(m) });
  }
  drop(code = 1006) {
    this.readyState = 3;
    this.onclose?.({ code });
  }
}

const make = (o: Partial<ConstructorParameters<typeof Connection>[0]> = {}) => {
  const log = { opened: 0, messages: [] as unknown[], closed: [] as { code: number; opened: boolean }[] };
  const c = new Connection({
    url: () => "ws://x/ws",
    makeSocket: (u) => new FakeSocket(u),
    onOpen: () => log.opened++,
    onMessage: (m) => log.messages.push(m),
    onClosed: (i) => (log.closed.push(i), true),
    retryMs: 100,
    deadAfterMs: 50,
    ...o,
  });
  return { c, log, last: () => FakeSocket.all[FakeSocket.all.length - 1]! };
};

beforeEach(() => {
  vi.useFakeTimers();
  FakeSocket.all = [];
});
afterEach(() => vi.useRealTimers());

describe("Connection", () => {
  test("connects, reports open, parses messages and ignores garbage", () => {
    const { c, log, last } = make();
    c.connect();
    expect(c.state).toBe("connecting");
    last().open();
    expect(c.connected).toBe(true);
    expect(log.opened).toBe(1);
    last().say({ t: "sessions" });
    last().say("not json {");
    expect(log.messages).toEqual([{ t: "sessions" }]);
  });
  test("sends only while open", () => {
    const { c, last } = make();
    c.connect();
    c.send({ t: "a" });
    expect(last().sent).toEqual([]);
    last().open();
    c.send({ t: "b" });
    expect(last().sent).toEqual(['{"t":"b"}']);
  });
  test("reconnects after a close, after the delay", async () => {
    const { c, log, last } = make();
    c.connect();
    last().open();
    last().drop(1006);
    await vi.advanceTimersByTimeAsync(0);
    expect(c.connected).toBe(false);
    expect(log.closed).toEqual([{ code: 1006, opened: true }]);
    expect(FakeSocket.all).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(100);
    expect(FakeSocket.all).toHaveLength(2);
  });
  test("tells whether the socket ever opened, and stops when asked", async () => {
    const { c, log, last } = make({ onClosed: (i) => (void i, false) });
    c.connect();
    last().drop(4401);
    await vi.advanceTimersByTimeAsync(500);
    expect(FakeSocket.all).toHaveLength(1);
    expect(log.opened).toBe(0);
  });
  test("close() is final: no reconnection", async () => {
    const { c, last } = make();
    c.connect();
    last().open();
    const s = last();
    c.close();
    s.drop(1000);
    await vi.advanceTimersByTimeAsync(500);
    expect(s.closed).toBe(true);
    expect(FakeSocket.all).toHaveLength(1);
  });
  test("a ping that nobody answers replaces the socket", async () => {
    const { c, last } = make();
    c.connect();
    last().open();
    const old = last();
    await vi.advanceTimersByTimeAsync(10);
    c.checkAlive();
    expect(old.sent).toEqual(['{"t":"ping"}']);
    await vi.advanceTimersByTimeAsync(60);
    expect(old.closed).toBe(true);
    expect(FakeSocket.all).toHaveLength(2);
  });
  test("a ping that is answered keeps the socket", async () => {
    const { c, last } = make();
    c.connect();
    last().open();
    const s = last();
    await vi.advanceTimersByTimeAsync(10);
    c.checkAlive();
    await vi.advanceTimersByTimeAsync(5);
    s.say({ t: "pong" });
    await vi.advanceTimersByTimeAsync(100);
    expect(s.closed).toBe(false);
    expect(FakeSocket.all).toHaveLength(1);
  });
  test("a socket found closed while nobody looked is replaced at once", () => {
    const { c, last } = make({ onClosed: () => false });
    c.connect();
    last().open();
    last().readyState = 3;
    c.checkAlive();
    expect(FakeSocket.all).toHaveLength(2);
  });
});

describe("judgeBuild", () => {
  const base = { clientProtocol: 1, typing: false, visible: true };
  test("same build: nothing to do; a dev server (no script): nothing", () => {
    expect(judgeBuild({ ...base, mine: "/a.js", theirs: { ui: "/a.js", protocol: 1 } })).toBe("same");
    expect(judgeBuild({ ...base, mine: null, theirs: { ui: "/b.js" } })).toBe("same");
    expect(judgeBuild({ ...base, mine: "/a.js", theirs: undefined })).toBe("same");
  });
  test("a newer build reloads, unless the person is typing in a visible tab", () => {
    expect(judgeBuild({ ...base, mine: "/a.js", theirs: { ui: "/b.js" } })).toBe("reload");
    expect(judgeBuild({ ...base, mine: "/a.js", theirs: { ui: "/b.js" }, typing: true })).toBe("wait");
    expect(judgeBuild({ ...base, mine: "/a.js", theirs: { ui: "/b.js" }, typing: true, visible: false })).toBe("reload");
  });
  test("the same build under another protocol cannot be fixed by reloading", () => {
    expect(judgeBuild({ ...base, mine: "/a.js", theirs: { ui: "/a.js", protocol: 2 } })).toEqual({ incompatible: { server: 2, client: 1 } });
  });
  test("a protocol mismatch with a newer build just reloads", () => {
    expect(judgeBuild({ ...base, mine: "/a.js", theirs: { ui: "/b.js", protocol: 2 } })).toBe("reload");
  });
});

describe("shouldReloadForProtocol", () => {
  test("at most once a minute, never while typing", () => {
    expect(shouldReloadForProtocol({ lastReloadAt: 0, now: 100_000, typing: false })).toBe(true);
    expect(shouldReloadForProtocol({ lastReloadAt: 70_000, now: 100_000, typing: false })).toBe(false);
    expect(shouldReloadForProtocol({ lastReloadAt: 0, now: 100_000, typing: true })).toBe(false);
  });
});
