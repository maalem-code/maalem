import { describe, expect, test } from "bun:test";
import type { IceConfig, RelayToApp, RelayToDaemon } from "@maalem/protocol";
import { Hub, type Conn } from "./hub.js";
import { MemoryStore, type DaemonDoc, type UserDoc } from "./store.js";

class Fake<M> implements Conn<M> {
  sent: M[] = [];
  closed?: { code?: number | undefined; reason?: string | undefined };
  send(m: M) { this.sent.push(m); }
  close(code?: number, reason?: string) { this.closed = { code, reason }; }
  last<T = Record<string, unknown>>(t: string): T | undefined { return [...this.sent].reverse().find((m) => (m as { t: string }).t === t) as T | undefined; }
  kinds() { return this.sent.map((m) => (m as { t: string }).t); }
}

const ana = { id: "ana", githubId: 1, login: "ana", createdAt: 1 } as UserDoc;
const bob = { id: "bob", githubId: 2, login: "bob", createdAt: 1 } as UserDoc;
const doc = (id: string, ownerId: string): DaemonDoc => ({ id, ownerId, name: id, tokenHash: `h-${id}`, createdAt: 1, workspaces: [] });
const ice = (relayFallback = true): IceConfig => ({ stun: ["stun:relay.test:3478"], relayFallback });

async function world(o: { relay?: boolean } = {}) {
  const store = new MemoryStore();
  const hub = new Hub(store, ice(o.relay ?? true), () => 500);
  const d1 = doc("d1", "ana");
  await store.createDaemon(d1);
  await store.createDaemon(doc("d2", "bob"));
  const dconn = new Fake<RelayToDaemon>();
  await hub.daemonOnline(d1, dconn);
  const aconn = new Fake<RelayToApp>();
  const app = await hub.appOnline(ana, aconn);
  return { store, hub, d1, dconn, aconn, app };
}

describe("Hub presence", () => {
  test("a daemon is told it is ready with the ICE config; a page gets who it is and its daemons", async () => {
    const { dconn, aconn } = await world();
    expect(dconn.sent[0]).toEqual({ t: "ready", daemonId: "d1", ice: ice() });
    expect(aconn.sent[0]).toMatchObject({ t: "me", user: { id: "ana", login: "ana" }, ice: ice() });
    expect(aconn.last<{ t: "daemons"; list: { id: string; online: boolean }[] }>("daemons")!.list).toMatchObject([{ id: "d1", online: true }]);
  });
  test("summaries from the daemon reach the owner's pages and the store, never someone else's", async () => {
    const { hub, store, aconn } = await world();
    const bconn = new Fake<RelayToApp>();
    await hub.appOnline(bob, bconn);
    await hub.daemonMessage("d1", { t: "hello", name: "Ana's laptop", version: "1", workspaces: [{ id: "w1", name: "Fix" }] });
    const list = aconn.last<{ t: "daemons"; list: { name: string; workspaces: { name: string }[] }[] }>("daemons")!.list;
    expect(list[0]).toMatchObject({ name: "Ana's laptop", workspaces: [{ name: "Fix" }] });
    expect((await store.daemon("d1"))?.workspaces).toHaveLength(1);
    expect(JSON.stringify(bconn.sent)).not.toContain("Fix");
    expect(bconn.last<{ t: "daemons"; list: unknown[] }>("daemons")!.list).toMatchObject([{ id: "d2", online: false }]);
  });
  test("a daemon from before the workspace list can still say hello and send its old session summaries", async () => {
    const { hub, aconn } = await world();
    await hub.daemonMessage("d1", { t: "sessions", list: [{ id: "s1", title: "secret title" }] });
    expect(JSON.stringify(aconn.sent)).not.toContain("secret title");
  });
  test("going offline keeps the last summary and tells the pages", async () => {
    const { hub, dconn, aconn, app } = await world();
    await hub.daemonMessage("d1", { t: "workspaces", list: [{ id: "w1", name: "T" }] });
    await hub.appMessage(app, { t: "connect", daemon: "d1" });
    await hub.daemonGone("d1", dconn);
    expect(aconn.kinds()).toContain("daemon_offline");
    const list = aconn.last<{ t: "daemons"; list: { online: boolean; workspaces: unknown[] }[] }>("daemons")!.list;
    expect(list[0]).toMatchObject({ online: false, workspaces: [{ id: "w1" }] });
  });
  test("a second connection replaces the first, and the first closing later does not take the daemon offline", async () => {
    const { hub, d1, dconn } = await world();
    const again = new Fake<RelayToDaemon>();
    await hub.daemonOnline(d1, again);
    expect(dconn.closed?.code).toBe(4000);
    await hub.daemonGone("d1", dconn);
    expect(hub.onlineCount().daemons).toBe(1);
  });
});

describe("Hub introductions", () => {
  test("connect → the daemon sees the peer and who they are, the page its peer id", async () => {
    const { hub, dconn, aconn, app } = await world();
    await hub.appMessage(app, { t: "connect", daemon: "d1" });
    expect(dconn.last("peer")).toMatchObject({ t: "peer", peer: app, user: { login: "ana" } });
    expect(aconn.last("connected")).toEqual({ t: "connected", daemon: "d1", peer: app });
  });
  test("a page cannot reach another account's daemon, nor tell it apart from a missing one", async () => {
    const { hub, aconn, app } = await world();
    await hub.appMessage(app, { t: "connect", daemon: "d2" });
    await hub.appMessage(app, { t: "connect", daemon: "ghost" });
    expect(aconn.sent.filter((m) => m.t === "daemon_offline")).toEqual([{ t: "daemon_offline", daemon: "d2" }, { t: "daemon_offline", daemon: "ghost" }]);
  });
  test("signalling is forwarded both ways, only between peers that connected", async () => {
    const { hub, dconn, aconn, app } = await world();
    await hub.appMessage(app, { t: "signal", daemon: "d1", data: { sdp: "early" } });
    expect(aconn.last("error")).toMatchObject({ message: "connect first" });
    expect(dconn.kinds()).not.toContain("signal");
    await hub.appMessage(app, { t: "connect", daemon: "d1" });
    await hub.appMessage(app, { t: "signal", daemon: "d1", data: { sdp: "offer" } });
    expect(dconn.last("signal")).toEqual({ t: "signal", peer: app, data: { sdp: "offer" } });
    await hub.daemonMessage("d1", { t: "signal", peer: app, data: { sdp: "answer" } });
    expect(aconn.last("signal")).toEqual({ t: "signal", daemon: "d1", data: { sdp: "answer" } });
  });
  test("a daemon cannot signal a page that did not connect to it", async () => {
    const { hub, aconn, app } = await world();
    await hub.daemonMessage("d1", { t: "signal", peer: app, data: 1 });
    expect(aconn.kinds()).not.toContain("signal");
  });
  test("leaving, or closing the page, tells the daemon", async () => {
    const { hub, dconn, app } = await world();
    await hub.appMessage(app, { t: "connect", daemon: "d1" });
    await hub.appMessage(app, { t: "leave", daemon: "d1" });
    expect(dconn.last("peer_gone")).toEqual({ t: "peer_gone", peer: app });
    await hub.appMessage(app, { t: "connect", daemon: "d1" });
    hub.appGone(app);
    expect(dconn.sent.filter((m) => m.t === "peer_gone")).toHaveLength(2);
  });
});

describe("Hub relay fallback", () => {
  test("frames flow both ways when the policy allows it", async () => {
    const { hub, dconn, aconn, app } = await world();
    await hub.appMessage(app, { t: "connect", daemon: "d1" });
    await hub.appMessage(app, { t: "frame", daemon: "d1", data: "up" });
    expect(dconn.last("frame")).toEqual({ t: "frame", peer: app, data: "up" });
    await hub.daemonMessage("d1", { t: "frame", peer: app, data: "down" });
    expect(aconn.last("frame")).toEqual({ t: "frame", daemon: "d1", data: "down" });
  });
  test("frames are refused when the service does not relay, in both directions", async () => {
    const { hub, dconn, aconn, app } = await world({ relay: false });
    await hub.appMessage(app, { t: "connect", daemon: "d1" });
    await hub.appMessage(app, { t: "frame", daemon: "d1", data: "up" });
    expect(aconn.last("error")).toMatchObject({ message: expect.stringContaining("does not relay") });
    expect(dconn.kinds()).not.toContain("frame");
    await hub.daemonMessage("d1", { t: "frame", peer: app, data: "down" });
    expect(aconn.kinds()).not.toContain("frame");
  });
});

describe("Hub peer_close", () => {
  test("the daemon ending a page's connection tells that page, and frames stop", async () => {
    const { hub, aconn, dconn, app } = await world();
    await hub.appMessage(app, { t: "connect", daemon: "d1" });
    await hub.daemonMessage("d1", { t: "peer_close", peer: app, reason: "revoked" });
    expect(aconn.last("peer_closed")).toEqual({ t: "peer_closed", daemon: "d1", reason: "revoked" });
    await hub.appMessage(app, { t: "frame", daemon: "d1", data: "x" });
    expect(dconn.kinds()).not.toContain("frame");
    expect(aconn.last("error")).toMatchObject({ message: "connect first" });
  });
});

describe("Hub removal", () => {
  test("removing a daemon cuts its connection and tells the pages", async () => {
    const { hub, dconn, aconn, app } = await world();
    await hub.appMessage(app, { t: "connect", daemon: "d1" });
    await hub.daemonRemoved("d1", "ana");
    expect(dconn.closed?.code).toBe(4001);
    expect(aconn.kinds()).toContain("daemon_offline");
    expect(hub.onlineCount().daemons).toBe(0);
  });
});
