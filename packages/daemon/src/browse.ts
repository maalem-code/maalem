import { existsSync } from "node:fs";
import os from "node:os";
import { open, readdir, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { git } from "./git.js";

export interface CheckoutFiles {
  files: string[];
  changed: Record<string, "A" | "M">;
}

/**
 * Tracked + untracked (not ignored) files of a checkout. `changed` = what differs from `base` (default HEAD):
 * "A" added or untracked, "M" modified. A repository without any commit has no base: everything is then "A".
 */
export async function listCheckout(dir: string, base = "HEAD", qualify: (f: string) => string = (f) => f): Promise<CheckoutFiles> {
  // git compares its index with the disk far faster than one look per file from here, and without holding everything else up
  const [index, gone, tracked, untracked] = await Promise.all([
    git(dir, ["ls-files", "-t", "-z"]),
    git(dir, ["ls-files", "-d", "-z"]),
    git(dir, ["diff", "--name-status", "-z", "--no-renames", base]).catch(() => ""),
    git(dir, ["ls-files", "-o", "--exclude-standard", "-z"]),
  ]);
  const changed: Record<string, "A" | "M"> = {};
  const parts = tracked.split("\0");
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const st = parts[i]!;
    if (st === "A" || st === "M") changed[qualify(parts[i + 1]!)] = st;
  }
  for (const f of untracked.split("\0")) if (f) changed[qualify(f)] = "A";
  const missing = new Set(gone.split("\0"));
  // "S": git does not look at it: left out of a sparse checkout, or kept as it is by hand (--skip-worktree). A conflicted file is listed several times
  const there = index.split("\0").filter((l) => l && (l[0] !== "S" || existsSync(path.join(dir, l.slice(2))))).map((l) => l.slice(2)).filter((f) => !missing.has(f));
  const files = new Set([...there, ...untracked.split("\0").filter(Boolean)].map(qualify));
  for (const k of Object.keys(changed)) if (!files.has(k)) delete changed[k];
  return { files: [...files].sort(), changed };
}

/** Read-only file access. Refuses anything that resolves outside `dir` (symlinks included) and anything that is not a regular file. */
/** Files a page can show but not read as text: sent whole, base64, with their type. */
const VIEWABLE: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", bmp: "image/bmp", avif: "image/avif", pdf: "application/pdf" };
export const MAX_VIEWABLE_BYTES = 5_000_000;

export async function readConfined(dir: string, rel: string): Promise<{ content: string; truncated: boolean; binary: boolean; mime?: string }> {
  const MAX_BYTES = 1_000_000;
  const abs = path.resolve(dir, rel);
  if (abs !== dir && !abs.startsWith(dir + path.sep)) throw new Error(`path outside worktree: ${rel}`);
  const real = await realpath(abs);
  const root = await realpath(dir);
  if (real !== root && !real.startsWith(root + path.sep)) throw new Error(`path outside worktree: ${rel}`);
  const st = await stat(real);
  if (!st.isFile()) throw new Error(`not a file: ${rel}`);
  const mime = VIEWABLE[path.extname(real).slice(1).toLowerCase()];
  const fh = await open(real, "r");
  try {
    if (mime) {
      if (st.size > MAX_VIEWABLE_BYTES) return { content: "", truncated: true, binary: true, mime };
      const whole = Buffer.alloc(st.size);
      await fh.read(whole, 0, whole.length, 0);
      return { content: whole.toString("base64"), truncated: false, binary: true, mime };
    }
    const buf = Buffer.alloc(Math.min(st.size, MAX_BYTES));
    await fh.read(buf, 0, buf.length, 0);
    if (buf.subarray(0, 8000).includes(0)) return { content: "", truncated: false, binary: true };
    return { content: buf.toString("utf8"), truncated: st.size > MAX_BYTES, binary: false };
  } finally {
    await fh.close();
  }
}

export interface DirListing {
  path: string;
  parent: string | null;
  home: string;
  /** The folder itself is the root of a git checkout. */
  isRepo: boolean;
  entries: { name: string; isRepo: boolean }[];
}

/** Sub-folders of a directory of the daemon's machine, to pick a repository to register. Folder names only, never file contents. */
export async function listDirs(dir: string | undefined, home = os.homedir()): Promise<DirListing> {
  const abs = path.resolve(dir?.trim() ? dir.replace(/^~(?=$|\/)/, home) : home);
  const names = await readdir(abs, { withFileTypes: true });
  const entries: DirListing["entries"] = [];
  for (const e of names) {
    if (e.name.startsWith(".") || e.name === "node_modules") continue;
    const full = path.join(abs, e.name);
    const isDir = e.isDirectory() || (e.isSymbolicLink() && (await stat(full).then((s) => s.isDirectory(), () => false)));
    if (isDir) entries.push({ name: e.name, isRepo: existsSync(path.join(full, ".git")) });
  }
  entries.sort((a, b) => Number(b.isRepo) - Number(a.isRepo) || a.name.localeCompare(b.name));
  const parent = path.dirname(abs);
  return { path: abs, parent: parent === abs ? null : parent, home, isRepo: existsSync(path.join(abs, ".git")), entries };
}
