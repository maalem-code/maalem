import { EventEmitter } from "node:events";

/**
 * What the daemon's connection handler sees of a page that arrived through the service: the surface of a `ws` socket that it uses.
 * Bytes go to the page as relay frames and come back the same way.
 */
export class PeerSocket extends EventEmitter {
  readonly OPEN = 1;
  readyState = 1;
  constructor(private readonly out: (data: string) => void, private readonly onClose: (code: number, reason: string) => void) {
    super();
  }
  send(data: string | Buffer): void {
    if (this.readyState === 1) this.out(String(data));
  }
  close(code = 1000, reason = ""): void {
    if (this.readyState !== 1) return;
    this.readyState = 3;
    this.onClose(code, reason);
    this.emit("close", code, Buffer.from(reason));
  }
  /** The page went away (it left, or the service dropped it). */
  gone(): void {
    if (this.readyState !== 1) return;
    this.readyState = 3;
    this.emit("close", 1001, Buffer.from("peer gone"));
  }
  ping(): void {}
  terminate(): void {
    this.gone();
  }
}
