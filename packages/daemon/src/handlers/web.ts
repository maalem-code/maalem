import { createWebProxy } from "../webproxy.js";
import type { Call, Handlers } from "./types.js";

/** One proxy per page connection: its requests and sockets end with it. */
const proxies = new WeakMap<Call["ws"], ReturnType<typeof createWebProxy>>();
function proxyOf({ app, ws }: Call) {
  let p = proxies.get(ws);
  if (!p) {
    const made = createWebProxy(() => [app.port]);
    proxies.set(ws, (p = made));
    ws.once("close", () => made.dispose());
  }
  return p;
}

export const webHandlers: Handlers<"web_request" | "web_cancel" | "web_ws_open" | "web_ws_send" | "web_ws_close"> = {
  web_request(m, c) {
    void proxyOf(c).request({ id: m.id, method: m.method, url: m.url, headers: m.headers, ...(m.body !== undefined ? { body: m.body } : {}) }, (part) => c.reply({ t: "web_response", session: c.s.id, id: m.id, ...part }));
  },
  web_cancel(m, c) {
    proxyOf(c).cancel(m.id);
  },
  web_ws_open(m, c) {
    proxyOf(c).open({ id: m.id, url: m.url, protocols: m.protocols, ...(m.cookie ? { cookie: m.cookie } : {}) }, (part) => c.reply({ t: "web_ws", session: c.s.id, id: m.id, ...part }));
  },
  web_ws_send(m, c) {
    proxyOf(c).send(m.id, m.data, m.binary);
  },
  web_ws_close(m, c) {
    proxyOf(c).close(m.id);
  },
};
