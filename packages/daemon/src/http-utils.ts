import { readFile } from "node:fs/promises";
import type http from "node:http";
import path from "node:path";

/** Small HTTP helpers of the daemon, kept apart from main.ts so that they can be tested. */

export const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".map": "application/json",
};

/** Serves the built UI from `root`: never outside it, SPA fallback for routes (not for missing assets). */
export async function serveStatic(root: string, urlPath: string, res: http.ServerResponse): Promise<void> {
  let rel: string;
  try {
    rel = decodeURIComponent(urlPath.split("?")[0] ?? "/");
  } catch {
    return void res.writeHead(400).end("bad request");
  }
  if (rel.includes("\0")) return void res.writeHead(400).end("bad request");
  let file = path.join(root, rel === "/" ? "index.html" : rel);
  if (file !== root && !file.startsWith(root + path.sep)) return void res.writeHead(403).end("forbidden");
  let body: Buffer;
  try {
    body = await readFile(file);
  } catch {
    if (path.extname(rel)) return void res.writeHead(404).end("not found");
    file = path.join(root, "index.html");
    try {
      body = await readFile(file);
    } catch {
      return void res.writeHead(503, { "content-type": "text/plain" }).end("UI not built. Run: bun run build:ui");
    }
  }
  res.writeHead(200, { "content-type": MIME[path.extname(file)] ?? "application/octet-stream" }).end(body);
}

export const json = (res: http.ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) =>
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", ...headers }).end(JSON.stringify(body));

/** Browser pages must come from the daemon's own origin (or an explicitly allowed one); non-browser clients send no Origin. */
export function sameOrigin(req: Pick<http.IncomingMessage, "headers">, extraOrigins: string[] = []): boolean {
  const origin = req.headers.origin;
  if (!origin) return true;
  if (extraOrigins.includes(origin)) return true;
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}

/** Reads a small request body; rejects (and drops the connection) past `max` bytes. */
export function readBody(req: http.IncomingMessage, max = 4096): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > max) {
        reject(new Error("body too large"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}
