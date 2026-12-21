import type { AppToRelay, DaemonToRelay, IceConfig, RelayDaemonInfo, RelayToApp, RelayToDaemon, RelayUserInfo, WorkspaceBrief } from "@maalem/protocol";
import type { DaemonDoc, RelayStore, UserDoc } from "./store.js";

/** One end of a WebSocket, as the hub needs it. */
export interface Conn<M> {
  send(msg: M): void;
  close(code?: number, reason?: string): void;
}

interface OnlineDaemon {
  doc: DaemonDoc;
  conn: Conn<RelayToDaemon>;
  name: string;
  workspaces: WorkspaceBrief[];
}
interface OnlineApp {
  id: string;
  user: UserDoc;
  conn: Conn<RelayToApp>;
  /** Daemons this page opened a peer with. */
  peers: Set<string>;
}

const userInfo = (u: UserDoc): RelayUserInfo => ({ id: u.id, login: u.login, ...(u.name ? { name: u.name } : {}), ...(u.avatarUrl ? { avatarUrl: u.avatarUrl } : {}) });

/**
 * Who is online and the introductions between a person's pages and their daemons: presence, session summaries, WebRTC signalling and,
 * when the policy allows it, a frame relay for when no direct connection can be made. It decides who may talk to whom (a page only
 * reaches daemons of its own account) and forwards opaque payloads; it never reads them.
 */
export class Hub {
  private daemons = new Map<string, OnlineDaemon>();
  private apps = new Map<string, OnlineApp>();
  private seq = 0;

  /** The settings that do not depend on who asks (the relay policy). */
  private get base(): IceConfig {
    return typeof this.iceSource === "function" ? this.iceSource("") : this.iceSource;
  }
  private iceFor(who: string): IceConfig {
    return typeof this.iceSource === "function" ? this.iceSource(who) : this.iceSource;
  }

  constructor(private readonly store: RelayStore, private readonly iceSource: IceConfig | ((who: string) => IceConfig), private readonly now: () => number = Date.now) {}

  // --- daemons -------------------------------------------------------------------------------

  /** A daemon connected with a valid token. A second connection of the same daemon replaces the first. */
  async daemonOnline(doc: DaemonDoc, conn: Conn<RelayToDaemon>): Promise<void> {
    const before = this.daemons.get(doc.id);
    this.daemons.set(doc.id, { doc, conn, name: doc.name, workspaces: doc.workspaces });
    if (before && before.conn !== conn) before.conn.close(4000, "replaced by a newer connection");
    conn.send({ t: "ready", daemonId: doc.id, ice: this.iceFor(doc.id) });
    await this.store.updateDaemon(doc.id, { lastSeen: this.now() });
    await this.pushDaemons(doc.ownerId);
  }

  async daemonMessage(daemonId: string, msg: DaemonToRelay): Promise<void> {
    const d = this.daemons.get(daemonId);
    if (!d) return;
    switch (msg.t) {
      case "hello":
        d.name = msg.name;
        d.workspaces = msg.workspaces;
        await this.store.updateDaemon(daemonId, { name: msg.name, workspaces: msg.workspaces, lastSeen: this.now() });
        await this.pushDaemons(d.doc.ownerId);
        break;
      case "workspaces":
        d.workspaces = msg.list;
        await this.store.updateDaemon(daemonId, { workspaces: msg.list, lastSeen: this.now() });
        await this.pushDaemons(d.doc.ownerId);
        break;
      case "sessions": // a daemon from before the workspace list: nothing to keep
        break;
      case "signal": {
        const app = this.apps.get(msg.peer);
        if (app?.peers.has(daemonId)) app.conn.send({ t: "signal", daemon: daemonId, data: msg.data });
        break;
      }
      case "frame": {
        const app = this.apps.get(msg.peer);
        if (app?.peers.has(daemonId) && this.base.relayFallback) app.conn.send({ t: "frame", daemon: daemonId, data: msg.data });
        break;
      }
      case "peer_close": {
        const app = this.apps.get(msg.peer);
        if (app?.peers.delete(daemonId)) app.conn.send({ t: "peer_closed", daemon: daemonId, reason: msg.reason });
        break;
      }
      case "pong":
        break;
    }
  }

  async daemonGone(daemonId: string, conn: Conn<RelayToDaemon>): Promise<void> {
    const d = this.daemons.get(daemonId);
    if (!d || d.conn !== conn) return; // an old connection closing after it was replaced
    this.daemons.delete(daemonId);
    for (const app of this.apps.values()) {
      if (app.peers.delete(daemonId)) app.conn.send({ t: "daemon_offline", daemon: daemonId });
    }
    await this.store.updateDaemon(daemonId, { lastSeen: this.now() });
    await this.pushDaemons(d.doc.ownerId);
  }

  // --- pages ---------------------------------------------------------------------------------

  /** A signed-in page connected. Returns its id (also the peer id the daemon sees). */
  async appOnline(user: UserDoc, conn: Conn<RelayToApp>): Promise<string> {
    const id = `p${++this.seq}`;
    this.apps.set(id, { id, user, conn, peers: new Set() });
    conn.send({ t: "me", user: userInfo(user), ice: this.iceFor(user.id) });
    conn.send({ t: "daemons", list: await this.listFor(user.id) });
    return id;
  }

  async appMessage(appId: string, msg: AppToRelay): Promise<void> {
    const app = this.apps.get(appId);
    if (!app) return;
    if (msg.t === "pong") return;
    const d = this.daemons.get(msg.daemon);
    // a daemon of someone else is indistinguishable from one that does not exist
    if (!d || d.doc.ownerId !== app.user.id) {
      app.conn.send(msg.t === "connect" || msg.t === "signal" || msg.t === "frame" ? { t: "daemon_offline", daemon: msg.daemon } : { t: "error", message: "unknown daemon" });
      return;
    }
    switch (msg.t) {
      case "connect":
        app.peers.add(msg.daemon);
        d.conn.send({ t: "peer", peer: appId, user: userInfo(app.user) });
        app.conn.send({ t: "connected", daemon: msg.daemon, peer: appId });
        break;
      case "signal":
        if (!app.peers.has(msg.daemon)) return void app.conn.send({ t: "error", message: "connect first" });
        d.conn.send({ t: "signal", peer: appId, data: msg.data });
        break;
      case "frame":
        if (!app.peers.has(msg.daemon)) return void app.conn.send({ t: "error", message: "connect first" });
        if (!this.base.relayFallback) return void app.conn.send({ t: "error", message: "this service does not relay traffic: a direct connection is needed" });
        d.conn.send({ t: "frame", peer: appId, data: msg.data });
        break;
      case "leave":
        if (app.peers.delete(msg.daemon)) d.conn.send({ t: "peer_gone", peer: appId });
        break;
    }
  }

  appGone(appId: string): void {
    const app = this.apps.get(appId);
    if (!app) return;
    this.apps.delete(appId);
    for (const daemonId of app.peers) this.daemons.get(daemonId)?.conn.send({ t: "peer_gone", peer: appId });
  }

  // --- listing -------------------------------------------------------------------------------

  async listFor(ownerId: string): Promise<RelayDaemonInfo[]> {
    const docs = await this.store.daemonsOf(ownerId);
    return docs
      .map((doc) => {
        const on = this.daemons.get(doc.id);
        return { id: doc.id, name: on?.name ?? doc.name, online: !!on, ...(doc.lastSeen ? { lastSeen: doc.lastSeen } : {}), workspaces: on?.workspaces ?? doc.workspaces ?? [] };
      })
      .sort((a, b) => Number(b.online) - Number(a.online) || a.name.localeCompare(b.name));
  }

  private async pushDaemons(ownerId: string): Promise<void> {
    const mine = [...this.apps.values()].filter((a) => a.user.id === ownerId);
    if (!mine.length) return;
    const list = await this.listFor(ownerId);
    for (const a of mine) a.conn.send({ t: "daemons", list });
  }

  /** The owner removed a daemon: cut it off and tell the pages. */
  async daemonRemoved(daemonId: string, ownerId: string): Promise<void> {
    const d = this.daemons.get(daemonId);
    if (d) {
      this.daemons.delete(daemonId);
      d.conn.close(4001, "removed from the account");
      for (const app of this.apps.values()) if (app.peers.delete(daemonId)) app.conn.send({ t: "daemon_offline", daemon: daemonId });
    }
    await this.pushDaemons(ownerId);
  }

  onlineCount(): { daemons: number; apps: number } {
    return { daemons: this.daemons.size, apps: this.apps.size };
  }
}
