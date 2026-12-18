import { describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { readBody, sameOrigin, serveStatic } from "./http-utils.js";

const root = mkdtempSync(path.join(os.tmpdir(), "maalem-static-"));
mkdirSync(path.join(root, "assets"));
writeFileSync(path.join(root, "index.html"), "<html>app</html>");
writeFileSync(path.join(root, "assets", "a.js"), "console.log(1)");
writeFileSync(path.join(path.dirname(root), "maalem-secret.txt"), "secret");

/** Runs serveStatic through a real HTTP server and returns status, type and body. */
async function get(urlPath: string) {
  const server = http.createServer((_req, res) => void serveStatic(root, urlPath, res));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  // raw socket: fetch would normalise `..` away before it reaches the server
  const text = await new Promise<string>((resolve) => {
    const req = http.request({ host: "127.0.0.1", port, path: "/", method: "GET" }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve(`${res.statusCode}|${res.headers["content-type"] ?? ""}|${Buffer.concat(chunks)}`));
    });
    req.end();
  });
  server.close();
  const [status, type, ...body] = text.split("|");
  return { status: Number(status), type, body: body.join("|") };
}

describe("serveStatic", () => {
  it("serves files with their type, and index at /", async () => {
    expect(await get("/assets/a.js")).toMatchObject({ status: 200, type: "text/javascript; charset=utf-8", body: "console.log(1)" });
    expect(await get("/")).toMatchObject({ status: 200, body: "<html>app</html>" });
  });
  it("falls back to index.html for routes but 404s a missing asset", async () => {
    expect((await get("/some/route")).body).toBe("<html>app</html>");
    expect((await get("/assets/missing.js")).status).toBe(404);
  });
  it("never leaves the root", async () => {
    for (const p of ["/../maalem-secret.txt", "/%2e%2e/maalem-secret.txt", "/assets/../../maalem-secret.txt", "/..%2fmaalem-secret.txt"]) {
      const r = await get(p);
      expect(r.body).not.toBe("secret");
    }
  });
  it("rejects malformed paths", async () => {
    expect((await get("/%E0%A4%A")).status).toBe(400);
    expect((await get("/a%00b")).status).toBe(400);
  });
});

describe("sameOrigin", () => {
  const req = (origin: string | undefined, host = "127.0.0.1:4317") => ({ headers: { ...(origin ? { origin } : {}), host } });
  it("accepts no Origin, the daemon's own origin and listed origins only", () => {
    expect(sameOrigin(req(undefined))).toBe(true);
    expect(sameOrigin(req("http://127.0.0.1:4317"))).toBe(true);
    expect(sameOrigin(req("http://evil.example"))).toBe(false);
    expect(sameOrigin(req("not a url"))).toBe(false);
    expect(sameOrigin(req("https://maalem.example"), ["https://maalem.example"])).toBe(true);
  });
});

describe("readBody", () => {
  it("reads a small body and refuses an oversized one", async () => {
    const server = http.createServer(async (req, res) => {
      try {
        res.end(await readBody(req, 10));
      } catch (e) {
        res.writeHead(413).end(String(e instanceof Error ? e.message : e));
      }
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
    expect(await (await fetch(url, { method: "POST", body: "héllo" })).text()).toBe("héllo");
    const big = await fetch(url, { method: "POST", body: "x".repeat(100) }).catch(() => null);
    expect(big === null || big.status === 413).toBe(true);
    server.close();
  });
});
