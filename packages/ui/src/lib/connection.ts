/** The few members of a WebSocket the connection uses, so tests can hand in a fake. */
export interface SocketLike {
  readyState: number;
  onopen: (() => void) | null;
  onclose: ((e: { code: number }) => void) | null;
  onmessage: ((m: { data: unknown }) => void) | null;
  send(data: string): void;
  close(): void;
}

const OPEN = 1;

export interface ConnectionOptions {
  url: () => string;
  makeSocket?: (url: string) => SocketLike;
  /** The socket just opened. */
  onOpen: () => void;
  /** A message arrived and parsed as JSON (what it is, is for the caller to check). */
  onMessage: (msg: unknown) => void;
  /** The socket closed: `opened` says whether it ever opened. Return false to stop reconnecting (e.g. the person is signed out). */
  onClosed: (info: { code: number; opened: boolean }) => Promise<boolean> | boolean;
  /** The connected flag changed (open, closed, replaced). */
  onConnected?: (connected: boolean) => void;
  /** Wait before reconnecting after a close. */
  retryMs?: number;
  /** How long a ping may stay unanswered before the socket is declared dead. */
  deadAfterMs?: number;
}

/**
 * The page's socket to the daemon: send, reconnect, and detect a socket that looks open but is dead (a tab that slept). It knows
 * nothing about the messages: the caller parses meaning, scope and cursors.
 */
export class Connection {
  private ws?: SocketLike;
  private lastHeard = Date.now();
  /** True while the socket is open. */
  connected = false;

  private setConnected(v: boolean): void {
    this.connected = v;
    this.o.onConnected?.(v);
  }

  constructor(private readonly o: ConnectionOptions) {}

  private make(): SocketLike {
    const url = this.o.url();
    return this.o.makeSocket ? this.o.makeSocket(url) : (new WebSocket(url) as unknown as SocketLike);
  }

  get state(): "none" | "connecting" | "open" | "closed" {
    if (!this.ws) return "none";
    return this.ws.readyState === 0 ? "connecting" : this.ws.readyState === OPEN ? "open" : "closed";
  }

  connect(): void {
    const ws = this.make();
    this.ws = ws;
    let opened = false;
    ws.onopen = () => {
      opened = true;
      this.setConnected(true);
      this.o.onOpen();
    };
    ws.onclose = async (e) => {
      if (this.ws !== ws) return; // a newer socket replaced this one
      this.setConnected(false);
      if (!(await this.o.onClosed({ code: e.code, opened }))) return;
      setTimeout(() => this.ws === ws && this.connect(), this.o.retryMs ?? 1500);
    };
    ws.onmessage = (m) => {
      this.lastHeard = Date.now();
      let msg: unknown;
      try {
        msg = JSON.parse(String(m.data));
      } catch {
        return;
      }
      this.o.onMessage(msg);
    };
  }

  send(msg: unknown): void {
    if (this.ws?.readyState === OPEN) this.ws.send(JSON.stringify(msg));
  }

  /** Closes for good (sign out): no reconnection. */
  close(): void {
    const ws = this.ws;
    this.ws = undefined;
    this.setConnected(false);
    ws?.close();
  }

  /**
   * A page that slept keeps a socket that looks open while the daemon went on working. Ask (`ping`); no answer within
   * `deadAfterMs` means drop the socket and reconnect: the caller's cursors replay what was missed.
   */
  checkAlive(): void {
    if (!this.ws) return;
    if (this.ws.readyState > OPEN) {
      this.ws = undefined; // closed while nobody was looking
      this.connect();
      return;
    }
    if (this.ws.readyState !== OPEN) return;
    const asked = Date.now();
    this.send({ t: "ping" });
    setTimeout(() => {
      const dead = this.ws;
      if (!dead || this.lastHeard >= asked || dead.readyState !== OPEN) return;
      // do not wait for a close handshake that may never come
      this.ws = undefined;
      dead.onclose = null;
      dead.close();
      this.setConnected(false);
      this.connect();
    }, this.o.deadAfterMs ?? 4000);
  }
}
