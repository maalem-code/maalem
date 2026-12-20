import type { SocketLike } from "./connection.js";

/** The members of a browser WebSocket this module uses (tests hand in a fake). */
export interface RawSocket {
  readyState: number;
  onopen: (() => void) | null;
  onclose: ((e: { code: number }) => void) | null;
  onmessage: ((m: { data: unknown }) => void) | null;
  send(data: string): void;
  close(): void;
}

/**
 * A daemon seen through the hosted service, as the socket `Connection` expects: one WebSocket to the service, a `connect` for the
 * chosen daemon, then every message of the daemon's own protocol travels as a `frame`. It opens when the daemon has accepted the
 * page, and closes when the service, the daemon or the network ends the link, so `Connection`'s reconnect and dead-socket checks work unchanged.
 */
export class RelaySocket implements SocketLike {
  readyState = 0;
  onopen: (() => void) | null = null;
  onclose: ((e: { code: number }) => void) | null = null;
  onmessage: ((m: { data: unknown }) => void) | null = null;
  private raw: RawSocket;

  constructor(url: string, private readonly daemon: string, make: (url: string) => RawSocket = (u) => new WebSocket(u) as unknown as RawSocket) {
    this.raw = make(url);
    this.raw.onopen = () => this.raw.send(JSON.stringify({ t: "connect", daemon }));
    this.raw.onclose = (e) => this.end(e.code);
    this.raw.onmessage = (m) => this.receive(m.data);
  }

  private end(code: number) {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.onclose?.({ code });
  }

  private receive(data: unknown) {
    let m: { t?: string; daemon?: string; data?: unknown; reason?: string };
    try {
      m = JSON.parse(String(data));
    } catch {
      return;
    }
    switch (m.t) {
      case "connected":
        if (m.daemon === this.daemon && this.readyState === 0) {
          this.readyState = 1;
          this.onopen?.();
        }
        break;
      case "frame":
        if (m.daemon === this.daemon && this.readyState === 1) this.onmessage?.({ data: m.data });
        break;
      case "ping":
        this.raw.send(JSON.stringify({ t: "pong" }));
        break;
      case "daemon_offline":
      case "peer_closed":
        if (m.daemon === this.daemon) {
          // 4401: the daemon refused the account (the same code the daemon's own socket uses), so the page does not retry for ever
          this.raw.close();
          this.end(m.t === "peer_closed" && m.reason === "revoked" ? 4401 : 4404);
        }
        break;
    }
  }

  send(data: string): void {
    if (this.readyState === 1) this.raw.send(JSON.stringify({ t: "frame", daemon: this.daemon, data }));
  }

  close(): void {
    if (this.readyState === 3) return;
    if (this.readyState === 1) this.raw.send(JSON.stringify({ t: "leave", daemon: this.daemon }));
    this.raw.close();
    this.readyState = 3;
  }
}
