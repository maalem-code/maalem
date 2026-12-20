import type { Atomic } from "./delivery-steps.js";
import { execFile } from "node:child_process";
import type { DeliveryItem } from "@maalem/protocol";
import { git } from "./git.js";
import type { Session } from "./session.js";
import type { Store } from "./store.js";

/** The git side of delivering one repository of a session. */
export interface GitMount {
  dir: string; // the session's worktree
  repoRoot: string; // the source repository (where the work lands locally)
  branch: string; // maalem/<id>
  base: string; // commit the branch started from
}

const run = (file: string, args: string[], cwd: string, timeout = 120_000) =>
  new Promise<string>((resolve, reject) => {
    execFile(file, args, { cwd, timeout, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, GH_PROMPT_DISABLED: "1", GIT_TERMINAL_PROMPT: "0" } }, (err, stdout, stderr) => {
      if (err) reject(new Error((stderr || stdout || err.message).toString().trim().split("\n").slice(-6).join("\n")));
      else resolve(stdout);
    });
  });
const tryGit = (cwd: string, args: string[]) => git(cwd, args).then((o) => o.trim(), () => "");

export interface Inspection {
  dirty: boolean;
  changedFiles: number;
  ahead: number;
  target: string;
  mergeable: "clean" | "conflict" | "unknown";
  remotes: string[];
  mergeBlocked?: string;
}

export async function inspectMount(m: GitMount): Promise<Inspection> {
  const [status, ahead, target, remotes, sourceDirty] = await Promise.all([
    tryGit(m.dir, ["status", "--porcelain=v1"]),
    tryGit(m.dir, ["rev-list", "--count", `${m.base}..HEAD`]),
    tryGit(m.repoRoot, ["symbolic-ref", "--short", "-q", "HEAD"]),
    tryGit(m.dir, ["remote"]),
    tryGit(m.repoRoot, ["status", "--porcelain=v1", "--untracked-files=no"]),
  ]);
  const changedFiles = status ? status.split("\n").length : 0;
  let mergeable: Inspection["mergeable"] = "unknown";
  if (target) {
    // Dry run in the object database: nothing is touched, conflicts are reported by the exit code.
    try {
      await git(m.repoRoot, ["merge-tree", "--write-tree", "--no-messages", target, m.branch]);
      mergeable = "clean";
    } catch (e) {
      mergeable = (e as { code?: number }).code === 1 ? "conflict" : "unknown";
    }
  }
  let mergeBlocked: string | undefined;
  if (!target) mergeBlocked = "the source repository is on a detached HEAD: check out the branch to merge into";
  else if (sourceDirty) mergeBlocked = `the source repository has uncommitted changes to tracked files: clean it first (it must be on ${target} and clean)`;
  return { dirty: changedFiles > 0, changedFiles, ahead: Number(ahead) || 0, target, mergeable, remotes: remotes ? remotes.split("\n") : [], mergeBlocked };
}

/** Commit everything in the worktree (what the agent left, ignoring what .gitignore ignores). */
/** Who a commit is attributed to (the committer stays the machine's identity). */
export interface Author {
  name: string;
  email?: string;
}
const authorEnv = (a?: Author): Record<string, string> | undefined =>
  a ? { GIT_AUTHOR_NAME: a.name, ...(a.email ? { GIT_AUTHOR_EMAIL: a.email } : {}) } : undefined;

export async function commitAll(m: GitMount, message: string, author?: Author): Promise<string> {
  await git(m.dir, ["add", "-A"]);
  const staged = await git(m.dir, ["diff", "--cached", "--name-only"]);
  if (!staged.trim()) throw new Error("nothing to commit");
  try {
    await git(m.dir, ["commit", "-q", "-m", message], authorEnv(author));
  } catch (e) {
    const msg = String((e as { stderr?: string }).stderr ?? e);
    if (/tell me who you are|empty ident|unable to auto-detect/i.test(msg)) throw new Error("git has no identity: set user.name and user.email (git config --global user.name …)");
    throw new Error(msg.trim().split("\n").slice(-4).join("\n"));
  }
  return (await git(m.dir, ["rev-parse", "HEAD"])).trim();
}

/** Merge the session branch into the branch checked out in the source repository (no fast-forward: the session stays visible in history). */
export async function mergeLocal(m: GitMount, message: string, author?: Author): Promise<{ target: string; commit: string }> {
  const info = await inspectMount(m);
  if (info.mergeBlocked) throw new Error(`cannot merge: ${info.mergeBlocked}`);
  if (info.dirty) throw new Error("commit the session's changes first");
  if (info.ahead === 0) throw new Error("nothing to merge: the branch has no commit");
  if (info.mergeable === "conflict") throw new Error(`merging ${m.branch} into ${info.target} would conflict: rebase or fix it in the session first`);
  try {
    await git(m.repoRoot, ["merge", "--no-ff", "-m", message, m.branch], authorEnv(author));
  } catch (e) {
    const files = await tryGit(m.repoRoot, ["diff", "--name-only", "--diff-filter=U"]);
    await git(m.repoRoot, ["merge", "--abort"]).catch(() => {});
    throw new Error(`merge failed and was aborted${files ? `; conflicts in: ${files.split("\n").join(", ")}` : `: ${String((e as { stderr?: string }).stderr ?? e).trim()}`}`);
  }
  return { target: info.target, commit: (await git(m.repoRoot, ["rev-parse", "HEAD"])).trim() };
}

/** Push the session branch. Never forced. */
export async function pushBranch(m: GitMount, remote: string): Promise<void> {
  const remotes = (await tryGit(m.dir, ["remote"])).split("\n").filter(Boolean);
  if (!remotes.includes(remote)) throw new Error(`unknown remote "${remote}" (available: ${remotes.join(", ") || "none"})`);
  await run("git", ["push", "-u", remote, m.branch], m.dir);
}

/** Open a pull request with the GitHub CLI (it uses the user's own `gh` login). `MAALEM_GH` overrides the binary (tests). */
export async function createPullRequest(m: GitMount, o: { title: string; body: string; base: string }): Promise<string> {
  const gh = process.env.MAALEM_GH || "gh";
  let out: string;
  try {
    out = await run(gh, ["pr", "create", "--head", m.branch, "--base", o.base, "--title", o.title, "--body", o.body], m.dir, 60_000);
  } catch (e) {
    if ((e as { code?: string }).code === "ENOENT" || /ENOENT/.test(String(e))) throw new Error("the GitHub CLI (gh) is not installed");
    throw e;
  }
  const url = /https?:\/\/\S+/.exec(out)?.[0];
  if (!url) throw new Error(`gh did not return a pull request URL: ${out.trim().slice(0, 200)}`);
  return url;
}

// ---------------------------------------------------------------------------------------------

export interface DeliveryHost {
  store: Store;
  session(id: string): Session | undefined;
  tasks(): { id: string }[];
  changed(taskId: string | undefined): void;
}

const lanes = new Map<string, Promise<unknown>>();
/** One git operation at a time per source repository (merge and push must not interleave). */
function exclusive<T>(repoRoot: string, fn: () => Promise<T>): Promise<T> {
  const next = (lanes.get(repoRoot) ?? Promise.resolve()).then(fn, fn);
  lanes.set(repoRoot, next.catch(() => {}));
  return next;
}

/**
 * Delivery of a task: the sessions land in a human-chosen order, and each repository of each session goes
 * commit -> push -> pull request (or local merge). Nothing here is reachable by an agent.
 */
export class DeliveryService {
  constructor(private host: DeliveryHost) {}

  /** The task's sessions in landing order, one item per repository that is still on disk. */
  async items(taskId: string): Promise<DeliveryItem[]> {
    const ranks = this.host.store.sessions.taskRanks(taskId);
    const sessions = [...ranks.keys()].map((id) => this.host.session(id)).filter((s): s is Session => !!s && s.state !== "closed");
    const flat: DeliveryItem[] = [];
    await Promise.all(
      sessions.map(async (s) => {
        const results = await Promise.all(
          s.mounts.map(async (m) => {
            const info = await inspectMount(m).catch(() => undefined);
            if (!info) return undefined;
            const d = this.host.store.sessions.getDelivery(s.id, m.name);
            const item: DeliveryItem = {
              session: s.id, mount: m.name, repo: m.repoRoot, branch: m.branch, rank: ranks.get(s.id) ?? 0,
              dirty: info.dirty, changedFiles: info.changedFiles, ahead: info.ahead, target: info.target, mergeable: info.mergeable,
              remotes: info.remotes, state: d.state, blockedBy: [], busy: s.state === "working" || s.state === "waiting-approval",
              ...(d.remote ? { remote: d.remote } : {}), ...(d.prUrl ? { prUrl: d.prUrl } : {}), ...(d.mergedInto ? { mergedInto: d.mergedInto } : {}),
              ...(info.mergeBlocked ? { mergeBlocked: info.mergeBlocked } : {}),
            };
            return item;
          }),
        );
        flat.push(...(results.filter(Boolean) as DeliveryItem[]));
      }),
    );
    flat.sort((a, b) => a.rank - b.rank || a.mount.localeCompare(b.mount));
    const pendingDelivery = (i: DeliveryItem) => (i.dirty || i.ahead > 0) && i.state !== "pr" && i.state !== "merged";
    flat.forEach((item, idx) => {
      item.blockedBy = flat.slice(0, idx).filter((e) => e.session !== item.session && pendingDelivery(e)).map((e) => ({ session: e.session, mount: e.mount }));
    });
    return flat;
  }

  private target(session: string, mountName: string): { s: Session; m: Session["mounts"][number] } {
    const s = this.host.session(session);
    const m = s?.mounts.find((x) => x.name === mountName);
    if (!s || !m) throw new Error("unknown session or repository");
    if (s.state === "closed") throw new Error("the session is closed");
    if (s.state === "working" || s.state === "waiting-approval") throw new Error("the agent is working: wait for the end of its turn");
    return { s, m };
  }

  private async item(s: Session, mountName: string): Promise<DeliveryItem> {
    const list = s.taskId ? await this.items(s.taskId) : [];
    const it = list.find((i) => i.session === s.id && i.mount === mountName);
    if (it) return it;
    // not in a task: no ordering, but the same facts
    const m = s.mounts.find((x) => x.name === mountName)!;
    const info = await inspectMount(m);
    const d = this.host.store.sessions.getDelivery(s.id, m.name);
    return { session: s.id, mount: m.name, repo: m.repoRoot, branch: m.branch, rank: 0, dirty: info.dirty, changedFiles: info.changedFiles, ahead: info.ahead, target: info.target, mergeable: info.mergeable, remotes: info.remotes, state: d.state, blockedBy: [], busy: false, ...(info.mergeBlocked ? { mergeBlocked: info.mergeBlocked } : {}) };
  }

  private done(s: Session) {
    this.host.changed(s.taskId);
  }

  async commit(session: string, mount: string, message: string, author?: Author): Promise<string> {
    const { s, m } = this.target(session, mount);
    const sha = await exclusive(m.repoRoot, () => commitAll(m, message, author));
    this.done(s);
    return sha;
  }

  async push(session: string, mount: string, remote = "origin", atomic: Atomic = (w) => w()): Promise<void> {
    const { s, m } = this.target(session, mount);
    // checks and action under the same lock: two requests for the same repository cannot both pass the checks
    await exclusive(m.repoRoot, async () => {
      const it = await this.item(s, mount);
      if (it.dirty) throw new Error("commit the session's changes first, or they would not be pushed");
      if (it.ahead === 0) throw new Error("nothing to push: the branch has no commit");
      if (it.state === "merged") throw new Error("already merged");
      await pushBranch(m, remote);
      atomic(() => this.host.store.sessions.setDelivery(s.id, m.name, { state: it.state === "pr" ? "pr" : "pushed", remote }));
    });
    this.done(s);
  }

  async pullRequest(session: string, mount: string, title: string, body: string, ignoreOrder = false, atomic: Atomic = (w) => w()): Promise<string> {
    const { s, m } = this.target(session, mount);
    const url = await exclusive(m.repoRoot, async () => {
      const it = await this.item(s, mount);
      if (it.state === "pr" && it.prUrl) throw new Error(`a pull request is already open: ${it.prUrl}`);
      if (it.state === "merged") throw new Error("already merged");
      if (it.state !== "pushed") throw new Error("push the branch first");
      if (it.dirty) throw new Error("commit the session's changes and push again first");
      if (!it.target) throw new Error("the source repository is on a detached HEAD: no base branch for the pull request");
      if (it.blockedBy.length && !ignoreOrder) throw new Error(`an earlier session of the task is not delivered yet (${it.blockedBy.map((b) => b.mount).join(", ")}): follow the order, or ignore it explicitly`);
      const u = await createPullRequest(m, { title, body, base: it.target });
      atomic(() => this.host.store.sessions.setDelivery(s.id, m.name, { state: "pr", prUrl: u }));
      return u;
    });
    this.done(s);
    return url;
  }

  async merge(session: string, mount: string, message: string, ignoreOrder = false, author?: Author, atomic: Atomic = (w) => w()): Promise<void> {
    const { s, m } = this.target(session, mount);
    await exclusive(m.repoRoot, async () => {
      const it = await this.item(s, mount);
      if (it.state === "merged") throw new Error("already merged");
      if (it.blockedBy.length && !ignoreOrder) throw new Error(`an earlier session of the task is not delivered yet (${it.blockedBy.map((b) => b.mount).join(", ")}): follow the order, or ignore it explicitly`);
      const res = await mergeLocal(m, message, author);
      atomic(() => this.host.store.sessions.setDelivery(s.id, m.name, { state: "merged", mergedInto: res.target }));
    });
    this.done(s);
  }
}
