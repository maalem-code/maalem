import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

const execFileP = promisify(execFile);

export async function git(cwd: string, args: string[], env?: Record<string, string>): Promise<string> {
  const { stdout } = await execFileP("git", args, { cwd, maxBuffer: 64 * 1024 * 1024, ...(env ? { env: { ...process.env, ...env } } : {}) });
  return stdout;
}

export interface Worktree {
  repoRoot: string;
  dir: string;
  branch: string;
  base: string; // commit the session branched from
}

/** Canonical top-level of the git repository containing `p` (throws if it is not one). */
export async function repoRootOf(p: string): Promise<string> {
  return (await git(p, ["rev-parse", "--show-toplevel"])).trim();
}

/** The commit a name points to (throws when there is none). */
export const commitOf = async (dir: string, ref: string) => (await git(dir, ["rev-parse", "--verify", `${ref}^{commit}`])).trim();

/**
 * One worktree per repo per session, placed outside the repo so it never pollutes it.
 * `dir` overrides the default location (multi-repo sessions group their worktrees in one folder); `start` is the commit to begin at (default: HEAD).
 * One that could not be made leaves nothing behind.
 */
export async function createWorktree(repo: string, id: string, dir?: string, start?: string): Promise<Worktree> {
  const repoRoot = await repoRootOf(repo);
  const base = start ?? (await commitOf(repoRoot, "HEAD"));
  const branch = `maalem/${id}`;
  dir ??= path.join(path.dirname(repoRoot), ".maalem-worktrees", path.basename(repoRoot), id);
  const wt = { repoRoot, dir, branch, base };
  const taken = existsSync(dir) || (await commitOf(repoRoot, `refs/heads/${branch}`).then(() => true, () => false));
  if (taken) throw new Error(`there is already a worktree or a branch for ${id}`);
  await git(repoRoot, ["worktree", "add", "-b", branch, dir, base]).catch(async (err) => {
    await removeWorktree(wt).catch(() => {}); // git makes the branch before the files: a full disk or a hook that refuses leaves it
    throw err;
  });
  return wt;
}

export async function removeWorktree(wt: Worktree): Promise<void> {
  await git(wt.repoRoot, ["worktree", "remove", "--force", wt.dir]).catch((err) => {
    if (existsSync(wt.dir)) throw err; // already gone (by hand, or by a removal that failed on a later repository): nothing left to remove
  });
  await git(wt.repoRoot, ["branch", "-D", wt.branch]).catch(() => {});
}

/** Everything the session changed since it branched, including untracked files. */
/** One diff at a time per worktree: `git add -N` takes the index lock, and a second one running at once fails (silently), hiding new files from the diff. */
const diffing = new Map<string, Promise<unknown>>();

export function diffAgainstBase(wt: Worktree): Promise<string> {
  const run = async () => {
    // Intent-to-add makes untracked files show up in `git diff`.
    // (the lock can still be held for a moment by another git command: try again before giving up on the new files)
    await git(wt.dir, ["add", "-N", "."]).catch(() => new Promise((r) => setTimeout(r, 60)).then(() => git(wt.dir, ["add", "-N", "."])).catch(() => {}));
    return git(wt.dir, ["--no-optional-locks", "-c", "core.quotePath=false", "-c", "diff.noprefix=false", "-c", "diff.mnemonicPrefix=false", "diff", "--no-color", wt.base]);
  };
  const next = (diffing.get(wt.dir) ?? Promise.resolve()).then(run, run);
  const tail = next.catch(() => {});
  diffing.set(wt.dir, tail);
  void tail.then(() => {
    if (diffing.get(wt.dir) === tail) diffing.delete(wt.dir);
  });
  return next;
}

export async function statusShort(wt: Worktree): Promise<string> {
  // read-only: without --no-optional-locks `git status` refreshes the index and can make a concurrent `add -N` fail
  return git(wt.dir, ["--no-optional-locks", "status", "--porcelain=v1", "-b"]);
}

export async function commitsSinceBase(wt: Worktree): Promise<string> {
  return git(wt.dir, ["log", "--oneline", `${wt.base}..HEAD`]);
}
