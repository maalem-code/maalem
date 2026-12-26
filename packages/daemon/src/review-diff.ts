import { eventAs, type ReviewCommit, type ReviewScope, type SessionEvent } from "@maalem/protocol";
import { diffAgainstBase, git, type Worktree } from "./git.js";
import { treeDiff } from "./snapshots.js";

export type ReviewMount = Worktree & { name: string };

const MAX_COMMITS = 200;
const ok = (dir: string, args: string[]) => git(dir, args).then((s) => s.trim(), () => "");
const names = (z: string) => z.split("\0").filter(Boolean);

/** The default branch, wherever this clone knows it: the remote's and the local one (a merge made here may not be pushed yet). */
async function defaultRefs(dir: string): Promise<string[]> {
  const head = await ok(dir, ["symbolic-ref", "-q", "--short", "refs/remotes/origin/HEAD"]);
  const name = head.replace(/^origin\//, "");
  const wanted = [head, "origin/main", "origin/master", name, "main", "master"].filter(Boolean);
  const found = await Promise.all([...new Set(wanted)].map(async (r) => ((await ok(dir, ["rev-parse", "-q", "--verify", `${r}^{commit}`])) ? r : "")));
  return found.filter(Boolean);
}

const isAncestor = (dir: string, a: string, b: string) => git(dir, ["merge-base", "--is-ancestor", a, b]).then(() => true, () => false);

/**
 * The part of a session's work the default branch does not have. It is counted from where the branch last met that branch (never
 * before the session's own start), and a file that reads the same there now (merged by squash, or a copy) is left out.
 */
async function pendingDiff(m: ReviewMount, refs: string[]): Promise<string> {
  const full = await diffAgainstBase(m); // also marks new files, so that the commands below see them
  if (!refs.length || !full) return full;
  let from = m.base;
  for (const ref of refs) {
    const met = await ok(m.dir, ["merge-base", ref, "HEAD"]);
    if (met && met !== from && (await isAncestor(m.dir, from, met))) from = met;
  }
  const list = async (ref: string) => new Set(names(await git(m.dir, ["--no-optional-locks", "diff", "--no-renames", "--name-only", "-z", ref, "--"])));
  const sets = await Promise.all([from, ...refs].map(list));
  const kept = [...sets[0]!].filter((f) => sets.every((s) => s.has(f)));
  if (!kept.length) return "";
  const only = kept.map((f) => `:(top,literal)${f}`);
  const chunks: string[] = [];
  for (let i = 0; i < only.length; i += 500) {
    chunks.push(await git(m.dir, ["--no-optional-locks", "-c", "core.quotePath=false", "-c", "diff.noprefix=false", "-c", "diff.mnemonicPrefix=false", "diff", "--no-color", from, "--", ...only.slice(i, i + 500)]));
  }
  return chunks.join("");
}

async function commitsOf(m: ReviewMount, refs: string[]): Promise<ReviewCommit[]> {
  const log = await ok(m.dir, ["log", `-n${MAX_COMMITS}`, "--format=%H%x1f%ct%x1f%s", `${m.base}..HEAD`]);
  if (!log) return [];
  const notOnMain = new Set((await ok(m.dir, ["rev-list", "HEAD", "--not", m.base, ...refs])).split("\n"));
  return log.split("\n").map((l) => {
    const [hash, at, subject] = l.split("\x1f") as [string, string, string];
    return { mount: m.name, hash, subject, at: Number(at) * 1000, onMain: refs.length > 0 && !notOnMain.has(hash) };
  });
}

export async function reviewDiff(mounts: ReviewMount[], events: SessionEvent[], scope: ReviewScope, seq?: number): Promise<{ parts: { mount: string; diff: string }[]; commits: ReviewCommit[] }> {
  const turn = scope === "turn" ? events.find((e) => e.seq === seq && e.kind === "turn_changes") : undefined;
  const changes = turn && eventAs(turn, "turn_changes")?.data;
  if (scope === "turn" && !changes) throw new Error("no such turn");
  const done = await Promise.all(
    mounts.map(async (m) => {
      const refs = await defaultRefs(m.dir);
      const part = changes?.parts.find((p) => p.mount === m.name);
      const diff = changes ? (part ? await treeDiff(m.dir, part.from, part.to) : "") : scope === "pending" ? await pendingDiff(m, refs) : await diffAgainstBase(m);
      return { part: { mount: m.name, diff }, commits: await commitsOf(m, refs) };
    }),
  );
  return { parts: done.map((d) => d.part), commits: done.flatMap((d) => d.commits) };
}
