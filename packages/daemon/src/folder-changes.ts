import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { realpath } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { FolderChange, FolderChanges } from "@maalem/protocol";
import { git } from "./git.js";

/**
 * Reads only: no lock on somebody else's index, and nothing its configuration names is run. That includes fetching an object that is missing
 * (`remote.<name>.uploadpack` is a command), and a bare repository hidden among the files of another one, whose configuration comes with a clone.
 */
const SAFE = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "safe.bareRepository=explicit", "-c", "core.hooksPath=/dev/null", "-c", "core.quotePath=false", "-c", "diff.noprefix=false", "-c", "diff.mnemonicPrefix=false"];
const plain = (dir: string, args: string[], env: Record<string, string> = {}) => git(dir, [...SAFE, ...args], { GIT_LITERAL_PATHSPECS: "1", GIT_NO_LAZY_FETCH: "1", GIT_ALLOW_PROTOCOL: "none", ...env });

/**
 * A repository's configuration can name programs that git runs on the files it compares (`filter.<name>.clean`, `.process`), and no
 * option turns them off: looking at a folder must not run them, so each one is emptied. Given through the environment because a
 * filter's name may hold a "=", which `-c` cannot express. A file kept by such a filter (Git LFS) may then show as changed.
 */
async function withoutFilters(dir: string): Promise<Record<string, string>> {
  const names = await plain(dir, ["config", "--name-only", "-z", "--get-regexp", "^filter\\."]).catch((e: { code?: number }) => { if (e.code === 1) return ""; throw e; }); // 1: there is none
  const env: Record<string, string> = {};
  const keys = [...new Set(lines(names))];
  keys.forEach((k, i) => { env[`GIT_CONFIG_KEY_${i}`] = k; env[`GIT_CONFIG_VALUE_${i}`] = k.endsWith(".required") ? "false" : ""; });
  return { GIT_CONFIG_COUNT: String(keys.length), ...env };
}
/** Runs git on a folder that is only looked at: no lock, no program of its configuration. */
export const read = async (dir: string, args: string[]) => plain(dir, args, args[0] === "diff" ? await withoutFilters(dir) : {});
const DIFF = ["diff", "--no-ext-diff", "--no-textconv", "--no-color", "--no-renames", "--submodule=short", "--ignore-submodules=dirty"];
const MAX_FILES = 2000;
const MAX_DIFF = 1_000_000;
const lines = (z: string) => z.split("\0").filter(Boolean);
/** `--name-status -z`: path -> what happened to it. */
const statuses = (z: string) => {
  const l = lines(z);
  const out = new Map<string, "A" | "D" | "M">();
  for (let i = 0; i + 1 < l.length; i += 2) out.set(l[i + 1]!, l[i] === "A" || l[i] === "D" ? (l[i] as "A" | "D") : "M");
  return out;
};

export interface Folder { id: string; name: string; dir: string }

/** Is HEAD one of the commits `ref` itself went through, rather than a branch that was merged into it? */
const onLine = async (dir: string, ref: string) => {
  const head = (await read(dir, ["rev-parse", "HEAD"])).trim();
  return (await read(dir, ["rev-list", "--first-parent", ref, "--not", "HEAD^@"])).split("\n").includes(head);
};

/** The commit this checkout's work starts from: where its branch left the default branch, or the shared one it was cut from. */
export async function baseOf(dir: string): Promise<{ base: string; against?: string }> {
  const head = await read(dir, ["symbolic-ref", "-q", "--short", "refs/remotes/origin/HEAD"]).then((s) => s.trim(), () => "");
  const since = async (ref: string) => {
    const base = await read(dir, ["merge-base", ref, "HEAD"]).then((s) => s.trim(), () => "");
    return base ? { base, against: ref, n: Number(await read(dir, ["rev-list", "--count", `${base}..HEAD`])) } : undefined;
  };
  for (const ref of [head, "origin/main", "origin/master", "main", "master"].filter(Boolean)) {
    const main = await since(ref);
    if (!main) continue;
    // work that left a shared branch such as develop is not all that develop has beyond main
    const shared = (await Promise.all(["origin/develop", "origin/dev"].filter((r) => r !== ref).map(async (r) => {
      const s = await since(r);
      return s && (s.n || (await onLine(dir, r))) ? s : undefined;
    }))).filter((x) => !!x);
    const { base, against } = [main, ...shared].sort((a, b) => a.n - b.n)[0]!;
    return { base, against };
  }
  return { base: "HEAD" };
}

/** Work that reached the default branch another way (a merged copy) stays "uncommitted" in a checkout nobody updated: tell it from real changes. */
async function markOnMain(dir: string, against: string, files: FolderChange[]): Promise<void> {
  const main = new Map((await read(dir, ["ls-tree", "-r", "-z", against]).then(lines)).map((l) => { const [meta, p] = l.split("\t"); return [p!, meta!.split(" ")[2]!]; }));
  for (const x of files) if (x.status === "D" && !main.has(x.path)) x.onMain = true;
  const there = files.filter((x) => x.status !== "D" && main.has(x.path)).slice(0, MAX_FILES);
  for (let i = 0; i < there.length; i += 200) {
    const part = there.slice(i, i + 200);
    // `--no-filters`: the files as they are, and none of the repository's programs
    const hash = (list: FolderChange[]) => read(dir, ["hash-object", "--no-filters", "--", ...list.map((x) => x.path)]).then((o) => o.trim().split("\n"));
    // one that is not a plain file (a submodule, a link to nowhere) fails them all: then one by one, that one left as it is
    const hashes = await hash(part).catch(() => Promise.all(part.map((x) => hash([x]).then((h) => h[0], () => ""))));
    part.forEach((x, n) => { if (hashes[n] && hashes[n] === main.get(x.path)) x.onMain = true; });
  }
}

/** Everything a checkout changes since it left the default branch, committed or not. It belongs to the folder: several sessions may have worked there. */
export async function folderChanges(f: Folder): Promise<FolderChanges> {
  try {
    const { base, against } = await baseOf(f.dir);
    const [branch, status, stat, pending, untracked, ahead] = await Promise.all([
      read(f.dir, ["branch", "--show-current"]).then((s) => s.trim()),
      read(f.dir, [...DIFF, "--name-status", "-z", base]).then(statuses),
      read(f.dir, [...DIFF, "--numstat", "-z", base]).then(lines),
      read(f.dir, [...DIFF, "--name-status", "-z", "HEAD"]).then(statuses),
      read(f.dir, ["ls-files", "-o", "--exclude-standard", "-z"]).then(lines),
      read(f.dir, ["rev-list", "--count", `${base}..HEAD`]).then(Number),
    ]);
    const counts = new Map(stat.map((l) => { const [a, d, ...p] = l.split("\t"); return [p.join("\t"), [Number(a) || 0, Number(d) || 0] as const]; }));
    const files: FolderChange[] = [...status].map(([p, st]) => {
      const [adds, dels] = counts.get(p) ?? [0, 0];
      return { path: p, status: st, adds, dels, pending: pending.has(p) };
    });
    const fresh = new Set(untracked);
    for (const p of untracked) if (!status.has(p)) files.push({ path: p, status: "A", pending: true });
    // back to what it was before the branch, but not committed: no change since the base, and still work that can be lost
    const undone: FolderChange[] = [...pending].filter(([p]) => !status.has(p) && !fresh.has(p)).map(([p, st]) => ({ path: p, status: st, pending: true }));
    const byPath = (a: FolderChange, b: FolderChange) => a.path.localeCompare(b.path);
    const behind = against ? Number(await read(f.dir, ["rev-list", "--count", `HEAD..${against}`])) : 0;
    if (against && behind) await markOnMain(f.dir, against, files.filter((x) => x.pending));
    files.push(...undone);
    // cut: what is not committed goes first, it is what one can lose
    const sent = files.sort((a, b) => Number(b.pending) - Number(a.pending) || byPath(a, b)).slice(0, MAX_FILES).sort(byPath);
    return { id: f.id, name: f.name, dir: f.dir, ...(isWorktree(f.dir) ? { worktree: true } : {}), ...(branch ? { branch } : {}), ...(against ? { against } : {}), behind, ahead, total: files.length, files: sent };
  } catch (e) {
    return { id: f.id, name: f.name, dir: f.dir, ahead: 0, behind: 0, total: 0, files: [], error: e instanceof Error ? e.message.split("\n")[0]! : String(e) };
  }
}

/** What a checkout has not committed: tracked files that are gone, and the ones that changed or are new (not the ignored ones). Paths from its top folder. */
export async function pendingPaths(top: string): Promise<{ gone: string[]; there: string[] }> {
  const [changed, added] = await Promise.all([read(top, [...DIFF, "--name-status", "-z", "HEAD"]).then(lines), read(top, ["ls-files", "-o", "--exclude-standard", "-z"]).then(lines)]);
  const gone: string[] = [];
  const there = new Set<string>();
  for (let i = 0; i + 1 < changed.length; i += 2) changed[i] === "D" ? gone.push(changed[i + 1]!) : there.add(changed[i + 1]!);
  return { gone, there: [...new Set([...there, ...added])] };
}

/** The diff of one file of a checkout, against the same commit as `folderChanges`, or only what is not committed. */
export async function folderDiff(dir: string, rel: string, uncommitted = false): Promise<string> {
  const abs = path.resolve(dir, rel);
  if (!abs.startsWith(path.resolve(dir) + path.sep)) // git writes C:/ where Windows writes C:\
    throw new Error(`path outside the folder: ${rel}`);
  const base = uncommitted ? "HEAD" : (await baseOf(dir)).base;
  let out = await read(dir, [...DIFF, base, "--", rel]);
  if (!out) out = await read(dir, [...DIFF, "HEAD", "--", rel]).catch(() => ""); // undone, not committed
  if (!out && (await read(dir, ["ls-files", "-o", "--exclude-standard", "-z", "--", rel]))) {
    // a new file git does not know yet; `--no-index` exits with 1 when there is a difference
    out = await read(dir, [...DIFF, "--no-index", "--", "/dev/null", rel]).catch((e: { code?: number; stdout?: string }) => { if (e.code === 1) return e.stdout ?? ""; throw e; });
  }
  return out.length > MAX_DIFF ? `${out.slice(0, out.lastIndexOf("\n", MAX_DIFF))}\n` : out;
}

/** Is this folder (or the checkout it is in) a linked worktree? Its `.git` is then a file that points to the repository; a submodule's points into `modules/`. */
export function isWorktree(dir: string): boolean {
  try {
    for (let d = dir; ; d = path.dirname(d)) {
      const st = statSync(path.join(d, ".git"), { throwIfNoEntry: false });
      if (st) return st.isFile() && st.size < 10_000 && /[\\/]worktrees[\\/][^\\/]+\s*$/.test(readFileSync(path.join(d, ".git"), "utf8"));
      if (path.dirname(d) === d) return false;
    }
  } catch {
    return false; // not readable, or a file by now: one odd folder must not cost the whole list
  }
}

const commonDir = async (dir: string) => realpath(path.resolve(dir, (await read(dir, ["rev-parse", "--git-common-dir"])).trim()));

/**
 * The folders to show: the workspace's repositories, in its order. For a session, only the ones it worked in, given the folders it was
 * seen in (the latest last): its own worktree stands for the repository, and a repository the workspace does not have is shown too.
 */
export async function foldersFor(repos: { id: string; name: string; path: string }[], places?: string[], home = os.homedir()): Promise<Folder[]> {
  const all = repos.map((r) => ({ id: r.id, name: r.name, dir: r.path }));
  if (!places) return all;
  const tops = new Map<string, string>(); // repository -> the checkout used last
  const found = await Promise.all(places.map((p) => read(p, ["rev-parse", "--show-toplevel"]).then((s) => s.trim() && path.resolve(s.trim()), () => "")));
  for (const top of new Set(found.filter(Boolean).reverse())) {
    const id = await commonDir(top);
    if (!tops.has(id)) tops.set(id, top);
  }
  const mine: Folder[] = [];
  for (const f of all) {
    const id = await commonDir(f.dir).catch(() => "");
    const top = tops.get(id);
    if (!top) continue;
    tops.delete(id);
    mine.push({ ...f, dir: top });
  }
  // the home folder is nobody's project (some keep their settings in git): everything in it would be a new file
  const homeDir = await realpath(home).catch(() => home);
  return [...mine, ...[...tops.values()].filter((dir) => dir !== homeDir).map((dir) => ({ id: `dir:${createHash("sha256").update(dir).digest("hex").slice(0, 16)}`, name: path.basename(dir), dir }))];
}
