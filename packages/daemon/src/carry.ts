import { constants, existsSync } from "node:fs";
import { copyFile, lstat, mkdir, readlink, realpath, rm, rmdir, symlink } from "node:fs/promises";
import path from "node:path";
import { conflict, limit } from "@maalem/protocol";
import { freeBytes, MIN_FREE } from "./disk.js";
import { pendingPaths, read } from "./folder-changes.js";

const absent = (e: NodeJS.ErrnoException) => { if (e.code === "ENOENT" || e.code === "ENOTDIR") return undefined; throw e; };
const look = (p: string) => lstat(p).catch(absent);

/** Makes `dir/rel` a real folder: a file or a link that stands in the way goes, so that nothing is ever written through a link. */
async function realFolder(dir: string, rel: string): Promise<void> {
  let at = dir;
  for (const part of rel.split("/").filter((x) => x && x !== ".")) {
    at = path.join(at, part);
    const st = await look(at);
    if (st?.isDirectory()) continue;
    if (st) await rm(at, { force: true });
    await mkdir(at);
  }
}

/** Is every folder on the way from `top` to `rel` a real one? Through a link, or a name that differs by its case, a path leads somewhere else. */
async function wayIsReal(top: string, rel: string): Promise<boolean> {
  let at = top;
  for (const part of path.dirname(rel).split("/").filter((x) => x && x !== ".")) {
    at = path.join(at, part);
    if (!(await look(at))?.isDirectory()) return false;
  }
  return true;
}

/** What git leaves in its folder while it waits for the person to finish something. */
const UNFINISHED = { MERGE_HEAD: "a merge", "rebase-merge": "a rebase", "rebase-apply": "a rebase", CHERRY_PICK_HEAD: "a cherry-pick", REVERT_HEAD: "a revert", sequencer: "a cherry-pick or a revert" };

/** Refuses a checkout whose files are not the person's work alone: half merged, with conflict marks. To ask before anything is created. */
export async function refuseUnfinished(checkout: string, name: string): Promise<void> {
  const gitDir = (await read(checkout, ["rev-parse", "--absolute-git-dir"])).trim();
  const what = Object.entries(UNFINISHED).find(([f]) => existsSync(path.join(gitDir, f)))?.[1];
  if (what) throw conflict(`${name}: ${what} is unfinished in ${checkout}: finish it (or give it up) before taking its uncommitted work along`);
  if (await read(checkout, ["ls-files", "--unmerged", "-z"])) throw conflict(`${name}: files are in conflict in ${checkout}: resolve them before taking its uncommitted work along`);
}

/** Refuses uncommitted work that would fill the disk of `into`. To ask before anything is created. */
export async function refuseTooLarge(checkouts: string[], into: string, free: (dir: string) => Promise<number> = freeBytes): Promise<void> {
  let size = 0;
  for (const c of checkouts) for (const rel of (await pendingPaths(c)).there) {
    const st = await look(path.join(c, rel));
    if (st?.isFile()) size += st.size;
  }
  if (size && (await free(into)) - size < MIN_FREE) throw limit(`not enough room on the disk for the uncommitted work (${Math.ceil(size / 1024 ** 2)} MB): at least 1 GB must stay free`);
}

/**
 * Puts in `to`, a fresh worktree on the same commit, what the checkout `from` has not committed: deleted files are removed, changed and new
 * ones copied. `from` is only read. What does not follow is named in `left`: what
 * is not a file (a submodule, a repository inside the repository), and a file that is still there but that git no longer follows and now
 * ignores (it may be a secret by now): the worktree keeps it as the commit has it.
 */
export async function carryPending(from: string, to: string): Promise<{ carried: number; left: string[] }> {
  const [source, target] = [await realpath(from), await realpath(to)];
  const within = (top: string, rel: string) => {
    const p = path.join(top, rel);
    if (!p.startsWith(top + path.sep)) throw new Error(`path outside the folder: ${rel}`);
    return p;
  };
  const { gone, there } = await pendingPaths(source);
  const left: string[] = [];
  let carried = 0;
  // deletions first: a file renamed only by the case of its name is one deleted and one new, the same file to some file systems
  const fold = (p: string) => p.normalize("NFC").toLowerCase();
  const names = new Map(there.map((p) => [fold(p), p]));
  for (const rel of gone) {
    const dst = within(target, rel);
    if (!(await wayIsReal(target, rel))) continue; // not where the commit put it: there is nothing of ours to delete
    const still = (await wayIsReal(source, rel)) ? await look(within(source, rel)) : undefined;
    if (still && !still.isDirectory()) {
      const twin = names.get(fold(rel));
      if (twin === undefined || (await look(within(source, twin)))?.ino !== still.ino) {
        left.push(rel);
        continue;
      }
    }
    if ((await look(dst))?.isDirectory()) await rmdir(dst).catch(() => {}); // a submodule's empty folder
    else await rm(dst, { force: true });
    // and the folders this empties, as git does (all real ones, see above)
    for (let d = path.dirname(dst); d !== target && (await rmdir(d).then(() => true, () => false)); d = path.dirname(d));
    carried++;
  }
  for (const rel of there) {
    const [src, dst] = [within(source, rel), within(target, rel)];
    const st = await look(src);
    if (!st) continue; // deleted since git listed it
    if ((!st.isFile() && !st.isSymbolicLink()) || !(await wayIsReal(source, rel))) {
      left.push(rel.replace(/\/$/, "")); // a repository of its own, a socket, a device
      continue;
    }
    await realFolder(target, path.dirname(rel));
    await rm(dst, { recursive: true, force: true });
    if (st.isSymbolicLink()) await symlink(await readlink(src), dst);
    else await copyFile(src, dst, constants.COPYFILE_FICLONE); // keeps the mode
    carried++;
  }
  return { carried, left };
}
