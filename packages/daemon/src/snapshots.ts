import { copyFile, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { TurnFile } from "@maalem/protocol";
import { git } from "./git.js";

/**
 * Pictures of a worktree, to say what changed between two moments whatever wrote the files (an editing tool, a shell command,
 * a subagent, a person). A picture is a git tree made through a throwaway copy of the index: the worktree's own index, branch
 * and files are not touched. Ignored files are not in it.
 */
export interface Snapshot {
  tree: string;
  head: string;
  /** When it was taken (ms): a commit older than this was written elsewhere before it came into the branch. */
  at: number;
}

export async function takeSnapshot(dir: string, now = Date.now()): Promise<Snapshot> {
  const tmp = await mkdtemp(path.join(os.tmpdir(), "maalem-index-"));
  const index = path.join(tmp, "index");
  try {
    const own = path.resolve(dir, (await git(dir, ["rev-parse", "--git-path", "index"])).trim());
    await copyFile(own, index).catch(() => {}); // keeps git's cache of file times; without it everything is read again
    await git(dir, ["add", "-A", "--", "."], { GIT_INDEX_FILE: index });
    const tree = (await git(dir, ["write-tree"], { GIT_INDEX_FILE: index })).trim();
    const head = (await git(dir, ["rev-parse", "HEAD"])).trim();
    return { tree, head, at: now };
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

const turnRef = (session: string) => `refs/maalem/turns/${session}`;
// the commits below only hold trees against git's garbage collection: nobody authored them
const AUTHOR = { GIT_AUTHOR_NAME: "Maalem", GIT_AUTHOR_EMAIL: "maalem@localhost", GIT_COMMITTER_NAME: "Maalem", GIT_COMMITTER_EMAIL: "maalem@localhost" };

/** Keeps both trees reachable (a private ref per session), so that the diff between them can be shown later. */
export async function keepTrees(dir: string, session: string, trees: string[]): Promise<void> {
  let parent = (await git(dir, ["rev-parse", "-q", "--verify", turnRef(session)]).catch(() => "")).trim();
  for (const tree of trees) parent = (await git(dir, ["commit-tree", tree, ...(parent ? ["-p", parent] : []), "-m", "maalem turn"], AUTHOR)).trim();
  await git(dir, ["update-ref", turnRef(session), parent]);
}

export async function dropTrees(repo: string, session: string): Promise<void> {
  await git(repo, ["update-ref", "-d", turnRef(session)]).catch(() => {});
}

const PLAIN = ["-c", "core.quotePath=false", "-c", "diff.noprefix=false", "-c", "diff.mnemonicPrefix=false"];
const DIFF = [...PLAIN, "diff", "--no-color", "--no-ext-diff", "--no-textconv"];
const fields = (z: string) => z.split("\0").filter(Boolean);
const hash = /^[0-9a-f]{40,64}$/;

/** The patch between two pictures. */
export async function treeDiff(dir: string, from: string, to: string): Promise<string> {
  if (!hash.test(from) || !hash.test(to)) throw new Error("not a snapshot");
  return git(dir, [...DIFF, from, to, "--"]);
}

/**
 * The files that differ between two pictures. `incoming` marks those that only came with commits written before the first
 * picture (the default branch merged or rebased into this one): the session did not write them in between.
 */
export async function changedBetween(dir: string, from: Snapshot, to: Snapshot): Promise<TurnFile[]> {
  if (from.tree === to.tree) return [];
  const range = [...DIFF, "--no-renames", "-z"];
  const [status, stat] = await Promise.all([
    git(dir, [...range, "--name-status", from.tree, to.tree]).then(fields),
    git(dir, [...range, "--numstat", from.tree, to.tree]).then(fields),
  ]);
  const counts = new Map(stat.map((l) => { const [a, d, ...p] = l.split("\t"); return [p.join("\t"), [Number(a) || 0, Number(d) || 0] as const]; }));
  const incoming = await incomingFiles(dir, from, to);
  const out: TurnFile[] = [];
  for (let i = 0; i + 1 < status.length; i += 2) {
    const file = status[i + 1]!;
    const [adds, dels] = counts.get(file) ?? [0, 0];
    out.push({ path: file, status: status[i] === "A" || status[i] === "D" ? (status[i] as "A" | "D") : "M", adds, dels, ...(incoming.has(file) ? { incoming: true } : {}) });
  }
  return out;
}

async function incomingFiles(dir: string, from: Snapshot, to: Snapshot): Promise<Set<string>> {
  if (from.head === to.head) return new Set();
  const commits = (await git(dir, ["log", "--no-merges", "--format=%H %ct", `${from.head}..${to.head}`]).catch(() => "")).split("\n").filter(Boolean).map((l) => l.split(" ") as [string, string]);
  const since = Math.floor(from.at / 1000);
  const touched = async (ids: string[]) =>
    ids.length ? new Set((await git(dir, [...PLAIN, "log", "--no-walk", "--no-renames", "--name-only", "--format=", "-z", ...ids])).split(/[\0\n]/).filter(Boolean)) : new Set<string>();
  const older = await touched(commits.filter(([, t]) => Number(t) < since).map(([h]) => h));
  if (!older.size) return older;
  // written here too, committed in between or not: then it is the session's, not only incoming
  const newer = await touched(commits.filter(([, t]) => Number(t) >= since).map(([h]) => h));
  const dirty = new Set(fields(await git(dir, [...DIFF, "--no-renames", "-z", "--name-only", to.head, to.tree])));
  for (const f of [...older]) if (newer.has(f) || dirty.has(f)) older.delete(f);
  return older;
}
