import type { ClientMessage, ServerMessage } from "@maalem/protocol";

/**
 * The page's half of the remote Web preview: it answers what the preview frame asks (on the preview origin) by asking the daemon.
 * The frame runs code an agent wrote, so the target is fixed here: whatever it asks goes to that one local server, nothing else.
 */
export type WebReply = Extract<ServerMessage, { t: "web_response" | "web_ws" }>;
export interface ProxyDeps {
  session: string;
  /** Origin of the local server being previewed (`http://127.0.0.1:3000`). */
  target: string;
  send(m: ClientMessage): void;
  /** Daemon answers for this session; returns how to stop listening. */
  listen(on: (m: WebReply) => void): () => void;
  onLocation?(path: string): void;
}

const LOOPBACK = /^(localhost|\[::1\]|127(\.\d{1,3}){3})$/;

/** The address on the target for what the frame asked, or undefined when that is another server. */
export function onTarget(raw: string, target: string): string | undefined {
  const base = new URL(target);
  let u: URL;
  try {
    u = new URL(raw, base);
  } catch {
    return undefined;
  }
  const port = (x: URL) => x.port || (/^(https|wss):$/.test(x.protocol) ? "443" : "80");
  // the app's own sockets name the preview host: they mean the target too
  if (!/^wss?:$/.test(u.protocol) && !/^https?:$/.test(u.protocol)) return undefined;
  if (LOOPBACK.test(u.hostname) && port(u) !== port(base)) return undefined;
  return base.origin + u.pathname + u.search;
}

/** The cookies the previewed server set: a service worker cannot keep them, so the page does, for as long as the preview is open. */
export function createJar() {
  const jar = new Map<string, string>();
  return {
    set(header: string) {
      const [pair = "", ...attrs] = header.split(";");
      const i = pair.indexOf("=");
      if (i < 1) return;
      const name = pair.slice(0, i).trim();
      const gone = attrs.some((a) => /^\s*max-age\s*=\s*(0|-)/i.test(a) || (/^\s*expires\s*=/i.test(a) && Date.parse(a.split("=")[1]!) < Date.now()));
      if (gone) jar.delete(name);
      else jar.set(name, pair.slice(i + 1).trim());
    },
    header: () => [...jar].map(([k, v]) => `${k}=${v}`).join("; "),
  };
}

const toBase64 = (b: ArrayBuffer) => {
  const u = new Uint8Array(b);
  let s = "";
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
};
const fromBase64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0)).buffer;

type FrameMessage =
  | { t: "fetch"; id: string; method: string; url: string; headers: [string, string][]; body?: ArrayBuffer }
  | { t: "ws-open"; id: string; url: string; protocols: string[] }
  | { t: "ws-send"; id: string; data: string | ArrayBuffer }
  | { t: "ws-close" | "cancel"; id: string }
  | { t: "location"; path: string };

export function attachProxy(port: MessagePort, d: ProxyDeps): () => void {
  const jar = createJar();
  const run = crypto.randomUUID().slice(0, 8); // ids of two previews must not meet at the daemon
  const open = new Map<string, "fetch" | "ws">();
  const id = (x: string) => `${run}-${x}`;
  const unlisten = d.listen((m) => {
    if (m.session !== d.session || !m.id.startsWith(`${run}-`)) return;
    const theirs = m.id.slice(run.length + 1);
    if (m.t === "web_response") {
      const headers = m.start?.headers.filter(([k, v]) => {
        if (k === "set-cookie") return (jar.set(v), false);
        return true;
      });
      // a redirect to the server's own absolute address stays inside the preview
      for (const h of headers ?? []) if (h[0].toLowerCase() === "location" && h[1].startsWith(d.target)) h[1] = h[1].slice(d.target.length) || "/";
      const data = m.data ? fromBase64(m.data) : undefined;
      port.postMessage({ id: theirs, ...(m.start ? { start: { ...m.start, headers } } : {}), ...(data ? { data } : {}), ...(m.done ? { done: true } : {}), ...(m.error ? { error: m.error } : {}) }, data ? [data] : []);
      if (m.done || m.error) open.delete(theirs);
    } else {
      const data = m.event === "message" ? (m.binary ? fromBase64(m.data ?? "") : m.data) : undefined;
      port.postMessage({ id: theirs, event: m.event, ...(data !== undefined ? { data, binary: !!m.binary } : {}), protocol: m.protocol, code: m.code, reason: m.reason });
      if (m.event === "close") open.delete(theirs);
    }
  });
  port.onmessage = (e: MessageEvent<FrameMessage>) => {
    const m = e.data;
    const session = d.session;
    if (m.t === "location") return d.onLocation?.(String(m.path).slice(0, 2000));
    if (m.t === "fetch") {
      const url = onTarget(m.url, d.target);
      if (!url) return port.postMessage({ id: m.id, error: "only the previewed server can be reached from the preview" });
      const headers = m.headers.filter(([k]) => !/^(cookie|origin|referer)$/i.test(k));
      const cookie = jar.header();
      if (cookie) headers.push(["cookie", cookie]);
      if (!/^(GET|HEAD)$/i.test(m.method)) headers.push(["origin", new URL(d.target).origin]);
      open.set(m.id, "fetch");
      d.send({ t: "web_request", session, id: id(m.id), method: m.method, url, headers, ...(m.body ? { body: toBase64(m.body) } : {}) });
    } else if (m.t === "ws-open") {
      const url = onTarget(m.url, d.target);
      if (!url) return port.postMessage({ id: m.id, event: "close", code: 1008, reason: "not the previewed server" });
      open.set(m.id, "ws");
      const cookie = jar.header();
      d.send({ t: "web_ws_open", session, id: id(m.id), url: url.replace(/^http/, "ws"), protocols: m.protocols.slice(0, 10), ...(cookie ? { cookie } : {}) });
    } else if (m.t === "ws-send") {
      const binary = typeof m.data !== "string";
      d.send({ t: "web_ws_send", session, id: id(m.id), data: typeof m.data === "string" ? m.data : toBase64(m.data), binary });
    } else if (m.t === "ws-close") d.send({ t: "web_ws_close", session, id: id(m.id) });
    else if (m.t === "cancel") (d.send({ t: "web_cancel", session, id: id(m.id) }), open.delete(m.id));
  };
  return () => {
    for (const [x, kind] of open) d.send(kind === "ws" ? { t: "web_ws_close", session: d.session, id: id(x) } : { t: "web_cancel", session: d.session, id: id(x) });
    open.clear();
    unlisten();
    port.close();
  };
}
