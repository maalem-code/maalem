// Inside the previewed app: a service worker cannot see WebSockets, so those to the app's own server go through the shell frame.
(() => {
  if (window.parent === window) return;
  const Native = window.WebSocket;
  const local = (u) => u.host === location.host || u.hostname === "localhost" || u.hostname === "[::1]" || /^127(\.\d{1,3}){3}$/.test(u.hostname);

  class Tunnel extends EventTarget {
    constructor(url, protocols) {
      super();
      this.url = url.href;
      this.readyState = 0;
      this.protocol = "";
      this.binaryType = "blob";
      this.bufferedAmount = 0;
      this.extensions = "";
      const channel = new MessageChannel();
      this._port = channel.port1;
      this._port.onmessage = (m) => this._on(m.data);
      window.parent.postMessage({ t: "ws-open", url: url.href, protocols: [].concat(protocols ?? []) }, location.origin, [channel.port2]);
    }
    _emit(e) {
      this[`on${e.type}`]?.call(this, e);
      this.dispatchEvent(e);
    }
    _on(d) {
      if (d.event === "open") {
        this.readyState = 1;
        this.protocol = d.protocol ?? "";
        this._emit(new Event("open"));
      } else if (d.event === "message") {
        const data = d.binary ? (this.binaryType === "arraybuffer" ? d.data : new Blob([d.data])) : d.data;
        this._emit(new MessageEvent("message", { data, origin: location.origin }));
      } else if (d.event === "close") {
        this.readyState = 3;
        this._emit(new CloseEvent("close", { code: d.code ?? 1006, reason: d.reason ?? "", wasClean: d.code === 1000 }));
      }
    }
    send(data) {
      if (this.readyState !== 1) return;
      if (data instanceof Blob) return void data.arrayBuffer().then((b) => this._port.postMessage({ t: "ws-send", data: b }));
      this._port.postMessage({ t: "ws-send", data: ArrayBuffer.isView(data) ? data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) : data });
    }
    close() {
      if (this.readyState >= 2) return;
      this.readyState = 2;
      this._port.postMessage({ t: "ws-close" });
    }
  }
  for (const [k, v] of Object.entries({ CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 })) Tunnel[k] = Tunnel.prototype[k] = v;

  window.WebSocket = new Proxy(Native, {
    construct(target, [url, protocols]) {
      const u = new URL(url, location.href);
      return local(u) ? new Tunnel(u, protocols) : new target(url, protocols);
    },
  });
  // the app's own service worker would take the place of the preview's
  if (navigator.serviceWorker) navigator.serviceWorker.register = () => Promise.reject(new Error("service workers are off in the preview"));
  const where = () => window.parent.postMessage({ t: "location", path: location.pathname + location.search + location.hash }, location.origin);
  for (const name of ["pushState", "replaceState"]) {
    const original = history[name].bind(history);
    history[name] = (...a) => (original(...a), where());
  }
  addEventListener("popstate", where);
  addEventListener("hashchange", where);
  where();
})();
