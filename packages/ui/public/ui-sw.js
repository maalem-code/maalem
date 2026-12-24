/*
 * Serves the interface of a daemon reached through the hosted service. When the page has adopted the daemon's build (src/lib/uiadopt.ts)
 * it left a pin and the build's start files in the Cache Storage; this worker answers the page and its assets from there, and asks an
 * open page to fetch any other asset from the daemon over its channel. Without a pin it does nothing.
 */
const PIN = "maalem-ui-pin";
const OURS = (path) => path === "/favicon.svg" || path.startsWith("/assets/") || path.startsWith("/agents/");

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

async function pinned() {
  const hit = await (await caches.open(PIN)).match("/pin");
  return hit ? hit.json().catch(() => undefined) : undefined;
}

/** Asks the open pages, one after the other, to fetch `path` from the daemon; the first that has it wins. */
async function fromDaemon(path) {
  for (const client of await self.clients.matchAll({ type: "window" })) {
    const got = await new Promise((resolve) => {
      const ch = new MessageChannel();
      const timer = setTimeout(() => resolve(undefined), 25000);
      ch.port1.onmessage = (m) => (clearTimeout(timer), resolve(m.data));
      client.postMessage({ t: "ui-need", path }, [ch.port2]);
    });
    if (got) return got;
  }
}

/*
 * A page that cannot be fetched must still be answered: a failed answer leaves the browser's own error page ("Webpage not
 * available" in the phone app), which stays there. This one comes back by itself. Too small for the interface's i18n.
 */
function offline() {
  const fr = self.navigator.language.startsWith("fr");
  const text = fr ? "Serveur injoignable, nouvel essai…" : "Cannot reach the server, retrying…";
  const html = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="refresh" content="3"><title>Maalem</title><body style="margin:0;min-height:100vh;display:grid;place-content:center;background:#09090b;color:#a1a1aa;font:14px system-ui,sans-serif">${text}`;
  return new Response(html, { status: 503, headers: { "content-type": "text/html; charset=utf-8" } });
}

async function answer(request, path) {
  const pin = await pinned();
  if (!pin) return path === "/" ? fetch(request).catch(offline) : fetch(request);
  const cache = await caches.open(pin.cache);
  if (path === "/") {
    // the sign-in page (or an error) is the service's own: only a signed-in person's page is replaced by the daemon's build
    const net = await fetch(request).catch(() => undefined);
    if (net && !(net.ok && /<script[^>]*type="module"/.test(await net.clone().text()))) return net;
    return (await cache.match("/")) ?? net ?? offline();
  }
  const hit = await cache.match(path);
  if (hit) return hit;
  const got = await fromDaemon(path);
  if (got) {
    const res = new Response(got.data, { headers: { "content-type": got.mime } });
    await cache.put(path, res.clone());
    return res;
  }
  return fetch(request);
}

self.addEventListener("fetch", (e) => {
  const { request } = e;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (!((request.mode === "navigate" && url.pathname === "/") || OURS(url.pathname))) return;
  // the kept files can become unreadable (a damaged cache after the app was killed): the network still has the interface
  e.respondWith(
    answer(request, url.pathname).catch(() => {
      const net = fetch(request);
      return url.pathname === "/" ? net.catch(offline) : net;
    }),
  );
});

// A click on a notification of the page (src/lib/desktopnotify.ts): hand it to an open page, which answers or opens the session.
self.addEventListener("notificationclick", (e) => {
  const data = e.notification.data;
  e.notification.close();
  if (!data?.session) return;
  const optionId = e.action ? data.choices?.[e.action] : undefined;
  const message = { t: "notification", session: data.session, permission: data.permission, optionId };
  e.waitUntil(
    (async () => {
      const [client] = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      if (!client) return void (await self.clients.openWindow("/"));
      client.postMessage(message);
      // an answer button does not pull the window forward; a click on the notification itself does
      if (!optionId) await client.focus().catch(() => {});
    })(),
  );
});
