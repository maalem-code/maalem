import type { ExternalConversation, RepoInfo } from "@maalem/protocol";
import { refuseUnfinished } from "./carry.js";
import { foldersFor } from "./folder-changes.js";
import { gitPlace } from "./git-place.js";
import { commitOf } from "./git.js";

/** Where the worktree of an adopted session begins in one repository. */
export interface StartPoint {
  commit: string;
  /** The checkout to take the uncommitted work from: one the session used, and that is still there. */
  checkout?: string;
  /** The session worked in this repository, as far as one can tell: what its branch already holds is its own work. */
  used: boolean;
}

/**
 * Where to go on from, by repository id: the branch the session was on, when it still exists (several sessions often share a checkout, which
 * may be on another branch by now), else what its checkout is on, else what the repository's folder is on. With `carry`, a checkout the session
 * used gives its own commit, since the uncommitted work is on top of that one; it is refused in the middle of a merge or the like. A repository
 * the session did not use, or whose checkout is gone, starts clean: what lies in its folder is somebody else's. Creates nothing.
 */
export async function startPoints(repos: RepoInfo[], past: Pick<ExternalConversation, "places" | "cwd" | "branch"> | undefined, carry: boolean): Promise<Map<string, StartPoint>> {
  const used = new Map((await foldersFor(repos, past?.places ?? [])).map((f) => [f.id, f.dir]));
  const branch = past?.branch && past.branch !== "HEAD" ? past.branch : undefined;
  // the branch is the one of the folder the session was in last: a branch of that name in another repository says nothing
  const place = past?.cwd ? gitPlace(past.cwd) : undefined;
  const wasIn = (r: RepoInfo) => (place ? gitPlace(r.path)?.common === place.common : repos.length === 1);
  const out = new Map<string, StartPoint>();
  for (const r of repos) {
    const checkout = used.get(r.id);
    if (carry && checkout) {
      await refuseUnfinished(checkout, r.name);
      out.set(r.id, { commit: await commitOf(checkout, "HEAD"), checkout, used: true });
      continue;
    }
    const own = branch && wasIn(r) ? await commitOf(r.path, `refs/heads/${branch}`).catch(() => undefined) : undefined;
    out.set(r.id, { commit: own ?? (await commitOf(checkout ?? r.path, "HEAD")), used: !past || !!checkout || !!own });
  }
  return out;
}
