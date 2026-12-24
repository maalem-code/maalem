import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { RepoInfo } from "@maalem/protocol";

/** Where a folder stands in git. */
export interface GitPlace {
  /** The checkout it is in. */
  top: string;
  /** The repository's own data, which a repository shares with its linked worktrees. */
  common: string;
  /** The repository's main folder: what to register for it. */
  root: string;
}

/**
 * Read from the `.git` entries, without starting git: there can be thousands of sessions to place. For a folder that is gone, its nearest
 * parent that exists. The home folder does not count as a repository (some keep their settings in one): everything would be in it.
 */
export function gitPlace(folder: string, home = os.homedir()): GitPlace | undefined {
  if (!path.isAbsolute(folder)) return undefined;
  try {
    let dir = folder;
    while (!existsSync(dir)) {
      const up = path.dirname(dir);
      if (up === dir) return undefined; // a drive that is not there (Windows)
      dir = up;
    }
    dir = realpathSync(dir);
    for (; ; dir = path.dirname(dir)) {
      const dot = path.join(dir, ".git");
      const st = statSync(dot, { throwIfNoEntry: false });
      if (st) {
        const place = st.isDirectory() ? { top: dir, common: realpathSync(dot), root: dir } : st.isFile() ? linked(dir, dot, st.size) : undefined; // a pipe would never end
        return place && place.root !== realpathSync(home) ? place : undefined;
      }
      if (path.dirname(dir) === dir) return undefined;
    }
  } catch {
    return undefined; // not readable, or it went away meanwhile
  }
}

/** A `.git` that is a file points to the data of a linked worktree (`<common>/worktrees/<name>`) or of a submodule. */
function linked(top: string, dot: string, size: number): GitPlace | undefined {
  const to = size < 10_000 ? /^gitdir: (.+?)\s*$/m.exec(readFileSync(dot, "utf8"))?.[1] : undefined;
  if (!to) return undefined;
  const data = path.resolve(top, to);
  if (path.basename(path.dirname(data)) !== "worktrees") return { top, common: realpathSync(data), root: top };
  const common = realpathSync(path.dirname(path.dirname(data)));
  return { top, common, root: path.basename(common) === ".git" ? path.dirname(common) : top };
}

/**
 * Finds the registered repository folders are in: the first of `dirs` that is in a repository decides. `root` when that repository is not
 * registered. Remembers what it read: make a new one for each list.
 */
export function repoFinder(repos: RepoInfo[], home?: string): (dirs: (string | undefined)[]) => { repoId?: string; root?: string } {
  const seen = new Map<string, GitPlace | undefined>();
  const place = (dir: string) => {
    if (!seen.has(dir)) seen.set(dir, gitPlace(dir, home));
    return seen.get(dir);
  };
  const known = repos.map((r) => ({ id: r.id, path: r.path, common: place(r.path)?.common }));
  return (dirs) => {
    const at = dirs.map((d) => (d ? place(d) : undefined)).find((p) => !!p);
    if (!at) return {};
    const repo = known.find((k) => k.path === at.top) ?? known.find((k) => k.common === at.common);
    return repo ? { repoId: repo.id } : { root: at.root };
  };
}
