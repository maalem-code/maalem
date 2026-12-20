import { readFile } from "node:fs/promises";
import path from "node:path";

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".woff2": "font/woff2", ".woff": "font/woff", ".webmanifest": "application/manifest+json",
};

/** The Maalem UI build, served by the service so a phone gets the same pages as the daemon's own. Files only, never a directory listing. */
export class UiFiles {
  constructor(private readonly root: string) {}

  /** The static file at `urlPath` (an asset), or undefined. Paths cannot leave the folder. */
  async file(urlPath: string): Promise<Response | undefined> {
    let rel: string;
    try {
      rel = decodeURIComponent(urlPath);
    } catch {
      return undefined;
    }
    if (rel.includes("\0") || !path.extname(rel)) return undefined;
    const file = path.join(this.root, rel);
    if (!file.startsWith(this.root + path.sep)) return undefined;
    try {
      return new Response(await readFile(file), { headers: { "content-type": MIME[path.extname(file)] ?? "application/octet-stream", "cache-control": rel.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache" } });
    } catch {
      return undefined;
    }
  }

  async index(): Promise<string | undefined> {
    return readFile(path.join(this.root, "index.html"), "utf8").catch(() => undefined);
  }

  /** The main script of the build, which open pages compare with their own to know they must reload. */
  async buildId(): Promise<string> {
    return /<script[^>]*type="module"[^>]*src="([^"]+)"/.exec((await this.index()) ?? "")?.[1] ?? "";
  }
}
