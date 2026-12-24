import { afterAll, expect, test } from "bun:test";
import { createWebProxy, type WebResponsePart, type WebSocketPart } from "./webproxy.js";

const app = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch(req, server) {
    if (new URL(req.url).pathname === "/ws") return server.upgrade(req) ? undefined : new Response("no", { status: 400 });
    return new Response(`${req.method} ${req.headers.get("cookie")} ${new URL(req.url).pathname}`, { headers: { "x-frame-options": "DENY", "set-cookie": "a=1", "content-type": "text/plain" } });
  },
  websocket: { message: (ws, m) => void ws.send(`echo ${m}`) },
});
afterAll(() => void app.stop(true));
const at = `http://127.0.0.1:${app.port}`;

test("replays a request and keeps what the preview needs of the answer", async () => {
  const parts: WebResponsePart[] = [];
  await createWebProxy(() => []).request({ id: "1", method: "get", url: `${at}/x`, headers: [["cookie", "s=2"], ["host", "evil"]] }, (p) => parts.push(p));
  const headers = new Map(parts[0]!.start!.headers);
  expect(headers.get("set-cookie")).toBe("a=1");
  expect(headers.has("x-frame-options")).toBe(false);
  expect(Buffer.from(parts.map((p) => p.data ?? "").join(""), "base64").toString()).toBe("GET s=2 /x");
  expect(parts.at(-1)).toEqual({ done: true });
});

test("reaches nothing but this machine, and never Maalem", async () => {
  const proxy = createWebProxy(() => [app.port!]);
  for (const url of [`${at}/x`, "http://169.254.169.254/", "file:///etc/passwd"]) {
    const parts: WebResponsePart[] = [];
    await proxy.request({ id: "1", method: "GET", url, headers: [] }, (p) => parts.push(p));
    expect(parts).toHaveLength(1);
    expect(parts[0]!.error).toBeTruthy();
  }
});

test("carries a WebSocket both ways", async () => {
  const proxy = createWebProxy(() => []);
  const got = await new Promise<WebSocketPart>((resolve) => {
    proxy.open({ id: "w", url: `ws://127.0.0.1:${app.port}/ws`, protocols: [] }, (p) => {
      if (p.event === "open") proxy.send("w", "hi", false);
      else resolve(p);
    });
  });
  expect(got).toEqual({ event: "message", data: "echo hi", binary: false });
  proxy.dispose();
});
