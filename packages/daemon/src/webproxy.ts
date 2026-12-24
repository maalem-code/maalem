import { loopbackTarget } from "./preview.js";

/**
 * The daemon's half of the remote Web preview: the previewed page's requests and WebSockets, replayed on this machine.
 * Loopback targets only, never Maalem itself. Everything opened for one connection is closed with it.
 */
const PIECE = 256 * 1024;
const MAX_OPEN = 200;
const NOT_SENT = new Set(["host", "connection", "content-length", "transfer-encoding", "upgrade", "accept-encoding"]);
/** Headers that describe the bytes on the wire (already decoded here), or that would forbid showing the page in the preview's frame. */
const NOT_RETURNED = new Set(["content-encoding", "content-length", "transfer-encoding", "connection", "x-frame-options", "content-security-policy", "content-security-policy-report-only", "set-cookie"]);
const METHODS = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]);

export interface WebResponsePart {
  start?: { status: number; statusText: string; headers: [string, string][] };
  data?: string;
  done?: boolean;
  error?: string;
}
export interface WebSocketPart {
  event: "open" | "message" | "close";
  data?: string;
  binary?: boolean;
  protocol?: string;
  code?: number;
  reason?: string;
}

export function createWebProxy(forbiddenPorts: () => number[]) {
  const requests = new Map<string, AbortController>();
  const sockets = new Map<string, WebSocket>();

  async function request(m: { id: string; method: string; url: string; headers: [string, string][]; body?: string }, send: (p: WebResponsePart) => void): Promise<void> {
    const abort = new AbortController();
    try {
      const method = m.method.toUpperCase();
      if (!METHODS.has(method)) throw new Error("method not allowed");
      if (requests.size >= MAX_OPEN) throw new Error("too many requests at once");
      const url = loopbackTarget(m.url, forbiddenPorts());
      const headers = new Headers();
      for (const [k, v] of m.headers) if (!NOT_SENT.has(k.toLowerCase())) headers.append(k, v);
      requests.set(m.id, abort);
      const res = await fetch(url, { method, headers, redirect: "manual", signal: abort.signal, ...(m.body && method !== "GET" && method !== "HEAD" ? { body: Buffer.from(m.body, "base64") } : {}) });
      const out: [string, string][] = [...res.headers].filter(([k]) => !NOT_RETURNED.has(k.toLowerCase()));
      for (const c of res.headers.getSetCookie()) out.push(["set-cookie", c]);
      send({ start: { status: res.status, statusText: res.statusText, headers: out } });
      for await (const chunk of res.body ?? []) {
        const b = Buffer.from(chunk as Uint8Array);
        for (let i = 0; i < b.length; i += PIECE) send({ data: b.subarray(i, i + PIECE).toString("base64") });
      }
      send({ done: true });
    } catch (e) {
      if (!abort.signal.aborted) send({ error: e instanceof Error ? e.message : String(e) });
    } finally {
      requests.delete(m.id);
    }
  }

  function open(m: { id: string; url: string; protocols: string[]; cookie?: string }, send: (p: WebSocketPart) => void): void {
    try {
      if (sockets.size >= MAX_OPEN) throw new Error("too many sockets");
      const url = loopbackTarget(m.url.replace(/^ws/i, "http"), forbiddenPorts());
      const headers: Record<string, string> = { origin: url.origin, ...(m.cookie ? { cookie: m.cookie } : {}) };
      url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
      // Bun's WebSocket takes headers next to the protocols; the DOM type does not say so
      const ws = new WebSocket(url, { headers, ...(m.protocols.length ? { protocols: m.protocols } : {}) } as unknown as string[]);
      ws.binaryType = "arraybuffer";
      sockets.set(m.id, ws);
      ws.onopen = () => send({ event: "open", protocol: ws.protocol });
      ws.onmessage = (e) => send(typeof e.data === "string" ? { event: "message", data: e.data, binary: false } : { event: "message", data: Buffer.from(e.data as ArrayBuffer).toString("base64"), binary: true });
      ws.onclose = (e) => {
        if (sockets.get(m.id) === ws) sockets.delete(m.id);
        send({ event: "close", code: e.code, reason: e.reason });
      };
    } catch (e) {
      send({ event: "close", code: 1006, reason: e instanceof Error ? e.message : String(e) });
    }
  }

  return {
    request,
    open,
    cancel: (id: string) => requests.get(id)?.abort(),
    send(id: string, data: string, binary: boolean) {
      const ws = sockets.get(id);
      if (ws?.readyState === 1) ws.send(binary ? Buffer.from(data, "base64") : data);
    },
    close: (id: string) => sockets.get(id)?.close(1000),
    dispose() {
      for (const a of requests.values()) a.abort();
      for (const s of sockets.values()) s.close(1000);
    },
  };
}
