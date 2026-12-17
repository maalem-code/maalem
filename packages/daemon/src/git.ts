import { execFile } from "node:child_process";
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

/**
 * One worktree per repo per session, placed outside the repo so it never pollutes it.
 * `dir` overrides the default location (multi-repo sessions group their worktrees in one folder).
 */
export async function createWorktree(repo: string, id: string, dir?: string): Promise<Worktree> {
  const repoRoot = await repoRootOf(repo);
  const base = (await git(repoRoot, ["rev-parse", "HEAD"])).trim();
  const branch = `maalem/${id}`;
  dir ??= path.join(path.dirname(repoRoot), ".maalem-worktrees", path.basename(repoRoot), id);
  await git(repoRoot, ["worktree", "add", "-b", branch, dir, base]);
  return { repoRoot, dir, branch, base };
}

export async function removeWorktree(wt: Worktree): Promise<void> {
  await git(wt.repoRoot, ["worktree", "remove", "--force", wt.dir]);
  await git(wt.repoRoot, ["branch", "-D", wt.branch]).catch(() => {});
}

/** Everything the session changed since it branched, including untracked files. */
export async function diffAgainstBase(wt: Worktree): Promise<string> {
  // Intent-to-add makes untracked files show up in `git diff`.
  await git(wt.dir, ["add", "-N", "."]).catch(() => {});
  return git(wt.dir, ["diff", "--no-color", wt.base]);
}

export async function statusShort(wt: Worktree): Promise<string> {
  return git(wt.dir, ["status", "--porcelain=v1", "-b"]);
}

export async function commitsSinceBase(wt: Worktree): Promise<string> {
  return git(wt.dir, ["log", "--oneline", `${wt.base}..HEAD`]);
}
