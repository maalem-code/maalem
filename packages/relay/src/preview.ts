import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "preview");
const FILES: Record<string, string> = { "shell.html": "text/html; charset=utf-8", "shell.js": "text/javascript; charset=utf-8", "sw.js": "text/javascript; charset=utf-8", "shim.js": "text/javascript; charset=utf-8" };

/**
 * The preview origin: a host of its own where previewed apps run, so that their code (written by agents) never shares an origin
 * with Maalem. It serves four static files and nothing else; the apps' content never reaches the service (the service worker
 * gets it from the Maalem page, which gets it from the daemon).
 */
export async function previewOrigin(pathname: string, appOrigin: string): Promise<Response> {
  const name = pathname.startsWith("/__maalem/") ? pathname.slice("/__maalem/".length) : "";
  if (!Object.hasOwn(FILES, name)) return new Response("Open this preview from Maalem.", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
  let body = await readFile(path.join(dir, name), "utf8");
  if (name === "shell.html") body = body.replace("__APP_ORIGIN__", appOrigin);
  return new Response(body, {
    headers: {
      "content-type": FILES[name]!,
      "cache-control": "no-cache",
      ...(name === "sw.js" ? { "service-worker-allowed": "/" } : {}),
      ...(name === "shell.html" ? { "content-security-policy": `frame-ancestors ${appOrigin}` } : {}),
    },
  });
}
