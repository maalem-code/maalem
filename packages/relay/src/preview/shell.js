// The frame between a Maalem page (its parent) and the previewed app (its child, same origin as this file).
// The service worker asks it for every request of the app; it asks the Maalem page, which asks the daemon.
(async () => {
  const APP = document.body.dataset.app;
  const self_ = new URL(location.href).searchParams.get("s") || "0";
  const say = (text) => (document.body.appendChild(document.createElement("p")).textContent = text);
  if (window.parent === window || !navigator.serviceWorker) return say("This page only works inside Maalem, in a browser with service workers.");
  await navigator.serviceWorker.register("/__maalem/sw.js", { scope: "/" });
  await navigator.serviceWorker.ready;
  if (!navigator.serviceWorker.controller) await new Promise((r) => navigator.serviceWorker.addEventListener("controllerchange", r, { once: true }));

  let port; // to the Maalem page
  let frame;
  let n = 0;
  const waiting = new Map(); // id -> the port of who asked (the service worker, or a socket of the app)
  const bridge = (from, message) => {
    const id = `${self_}-${++n}`;
    waiting.set(id, from);
    port.postMessage({ ...message, id });
    from.onmessage = (e) => {
      port.postMessage({ ...e.data, id });
      if (e.data.t === "cancel" || e.data.t === "ws-close") waiting.delete(id);
    };
  };

  navigator.serviceWorker.addEventListener("message", (e) => {
    if (e.data?.t === "fetch" && port) bridge(e.ports[0], e.data);
  });
  navigator.serviceWorker.startMessages();

  addEventListener("message", (e) => {
    // the app: its sockets, and where it is now
    if (frame && e.source === frame.contentWindow && e.origin === location.origin) {
      if (e.data?.t === "ws-open" && port) bridge(e.ports[0], e.data);
      else if (e.data?.t === "location") port?.postMessage(e.data);
      return;
    }
    if (e.source !== window.parent || e.origin !== APP || e.data?.t !== "maalem-preview-open" || !e.ports[0]) return;
    port = e.ports[0];
    port.onmessage = (m) => {
      const to = waiting.get(m.data.id);
      if (!to) return;
      to.postMessage(m.data);
      if (m.data.done || m.data.error || m.data.event === "close") waiting.delete(m.data.id);
    };
    navigator.serviceWorker.controller.postMessage({ t: "expect", s: self_ });
    frame?.remove();
    frame = document.createElement("iframe");
    frame.sandbox = "allow-scripts allow-forms allow-same-origin allow-popups allow-modals allow-downloads";
    frame.src = e.data.path;
    document.body.appendChild(frame);
  });
  window.parent.postMessage({ t: "maalem-preview-ready" }, APP);
})();
