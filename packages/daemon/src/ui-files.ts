import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MIME } from "./http-utils.js";

/** The built UI this daemon serves (MAALEM_UI, or the repository's `packages/ui/dist`). */
export const UI_DIST = process.env.MAALEM_UI ? path.resolve(process.env.MAALEM_UI) : path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../ui/dist");

/** One file of the UI build for a page that cannot reach the daemon's HTTP port: `/` is index.html, anything else needs an extension and cannot leave `root`. */
export async function readUiFile(root: string, urlPath: string): Promise<{ mime: string; data: Buffer } | undefined> {
  const rel = urlPath === "/" ? "/index.html" : urlPath;
  if (rel.includes("\0") || rel.includes("\\") || !path.extname(rel)) return undefined;
  const file = path.join(root, rel);
  if (!file.startsWith(root + path.sep)) return undefined;
  try {
    return { mime: MIME[path.extname(file)] ?? "application/octet-stream", data: await readFile(file) };
  } catch {
    return undefined;
  }
}
