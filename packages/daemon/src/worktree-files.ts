import path from "node:path";
import { listCheckout, readConfined, type CheckoutFiles } from "./browse.js";
import { diffAgainstBase, statusShort, type Worktree } from "./git.js";
import { MAX_HITS, searchCheckout, type SearchOpts } from "./search.js";

/** A repository checked out for a session. */
export type Mount = Worktree & { name: string; repoId: string };

/**
 * Everything that reads a session's worktrees: browsing, search, diff and the path rules that confine the agent and the UI to them.
 * With one repository paths are plain; with several they are qualified `<repoName>/<path>`.
 */
export class WorktreeFiles {
  constructor(
    private readonly mounts: readonly Mount[],
    private readonly cwd: string,
  ) {}

  /** An absolute path the agent asked for, accepted only inside one of the worktrees. */
  scoped(p: string): string {
    const abs = path.resolve(this.cwd, p);
    if (!this.mounts.some((m) => abs === m.dir || abs.startsWith(m.dir + path.sep))) throw new Error(`path outside worktree: ${p}`);
    return abs;
  }

  /** `back/src/a.ts` -> the mount `back` and its absolute path. With a single repo, paths are not qualified. */
  locate(rel: string): { mount: Mount; abs: string } {
    if (this.mounts.length === 1) {
      const mount = this.mounts[0]!;
      return { mount, abs: this.scopedIn(mount, rel) };
    }
    const [first, ...rest] = rel.split("/");
    const mount = this.mounts.find((m) => m.name === first);
    if (!mount || !rest.length) throw new Error(`unknown repository in path: ${rel}`);
    return { mount, abs: this.scopedIn(mount, rest.join("/")) };
  }

  private scopedIn(mount: Mount, rel: string): string {
    const abs = path.resolve(mount.dir, rel);
    if (abs !== mount.dir && !abs.startsWith(mount.dir + path.sep)) throw new Error(`path outside worktree: ${rel}`);
    return abs;
  }

  private qualify(m: Mount): (f: string) => string {
    const multi = this.mounts.length > 1;
    return (f) => (multi ? `${m.name}/${f}` : f);
  }

  /** Tracked + untracked (not ignored) files of every worktree. */
  async list(): Promise<CheckoutFiles> {
    const lists = await Promise.all(this.mounts.map((m) => listCheckout(m.dir, m.base, this.qualify(m))));
    // working tree vs the commit the session started from: committed and uncommitted edits alike
    return { files: lists.flatMap((l) => l.files).sort(), changed: Object.assign({}, ...lists.map((l) => l.changed)) };
  }

  /** Text search in the worktree(s). */
  async search(o: SearchOpts) {
    const parts = await Promise.all(this.mounts.map((m) => searchCheckout(m.dir, o, this.qualify(m))));
    const hits = parts.flatMap((p) => p.hits);
    return { hits: hits.slice(0, MAX_HITS), truncated: hits.length > MAX_HITS || parts.some((p) => p.truncated), error: parts.find((p) => p.error)?.error };
  }

  /** Read-only file access for the UI. Refuses anything that resolves outside the worktree (symlinks included). */
  async read(rel: string): Promise<{ content: string; truncated: boolean; binary: boolean; mime?: string }> {
    const { mount } = this.locate(rel);
    return readConfined(mount.dir, this.mounts.length === 1 ? rel : rel.split("/").slice(1).join("/"));
  }

  /** One diff per repository, each against the commit its branch started from. */
  async diff(): Promise<{ mount: string; diff: string; status: string }[]> {
    return Promise.all(
      this.mounts.map(async (m) => {
        const [diff, status] = await Promise.all([diffAgainstBase(m), statusShort(m)]);
        return { mount: m.name, diff, status };
      }),
    );
  }
}
