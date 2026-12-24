// Every request of the previewed app goes to the shell frame, which has the daemon answer it. Nothing is cached.
const OWN = "/__maalem/";
const owners = new Map(); // client id -> shell id
let expected = "";
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("message", (e) => e.data?.t === "expect" && (expected = e.data.s));

const loopback = (h) => h === "localhost" || h === "[::1]" || /^127(\.\d{1,3}){3}$/.test(h);

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  const mine = url.origin === self.location.origin;
  if (mine ? url.pathname.startsWith(OWN) : !loopback(url.hostname)) return; // ours, or the public internet: untouched
  e.respondWith(answer(e, mine ? url.pathname + url.search : url.href));
});

async function shellFor(e) {
  const shells = (await self.clients.matchAll({ type: "window", includeUncontrolled: true })).filter((c) => new URL(c.url).pathname === `${OWN}shell.html`);
  const s = owners.get(e.clientId) ?? (e.request.mode === "navigate" ? expected : undefined) ?? expected;
  if (e.resultingClientId && s) owners.set(e.resultingClientId, s);
  return shells.find((c) => new URL(c.url).searchParams.get("s") === s) ?? shells[shells.length - 1];
}

const failed = (text) => new Response(`Preview: ${text}`, { status: 502, headers: { "content-type": "text/plain; charset=utf-8" } });

async function answer(e, url) {
  const shell = await shellFor(e);
  if (!shell) return failed("the Maalem page is gone, reload the preview");
  const request = e.request;
  const headers = [...request.headers];
  const body = request.method === "GET" || request.method === "HEAD" ? undefined : await request.arrayBuffer();
  const channel = new MessageChannel();
  const port = channel.port1;
  return new Promise((resolve) => {
    let controller;
    const giveUp = setTimeout(() => resolve(failed("no answer from the daemon")), 60000);
    port.onmessage = (m) => {
      const d = m.data;
      if (d.start) {
        clearTimeout(giveUp);
        resolve(response(d.start, new ReadableStream({ start: (c) => void (controller = c), cancel: () => port.postMessage({ t: "cancel" }) })));
      }
      if (d.data) controller?.enqueue(new Uint8Array(d.data));
      if (d.done) controller?.close();
      if (d.error) {
        clearTimeout(giveUp);
        if (controller) controller.error(new Error(d.error));
        else resolve(failed(d.error));
      }
    };
    shell.postMessage({ t: "fetch", method: request.method, url, headers, body }, [channel.port2]);
  });
}

function response(start, stream) {
  const headers = new Headers(start.headers);
  if ([301, 302, 303, 307, 308].includes(start.status)) return new Response(null, { status: start.status, headers });
  if ([101, 204, 205, 304].includes(start.status)) return new Response(null, { status: start.status === 101 ? 502 : start.status, headers });
  if (!/^text\/html/i.test(headers.get("content-type") ?? "")) return new Response(stream, { status: start.status, headers });
  return new Response(withShim(stream), { status: start.status, headers });
}

/** The script that carries the app's WebSockets, put first in its HTML. */
function withShim(stream) {
  const tag = new TextEncoder().encode(`<script src="${OWN}shim.js"></scr` + `ipt>`);
  let first = true;
  return stream.pipeThrough(
    new TransformStream({
      transform(chunk, c) {
        if (first) {
          first = false;
          const text = new TextDecoder("latin1").decode(chunk.subarray(0, 4096));
          const m = /<head[^>]*>|<!doctype[^>]*>/i.exec(text);
          const at = m ? m.index + m[0].length : 0;
          c.enqueue(chunk.subarray(0, at));
          c.enqueue(tag);
          c.enqueue(chunk.subarray(at));
        } else c.enqueue(chunk);
      },
    }),
  );
}
