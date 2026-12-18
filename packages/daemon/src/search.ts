import { execFile } from "node:child_process";
import type { SearchHit } from "@maalem/protocol";

export const MAX_HITS = 1000;
const MAX_LINE = 300;

export interface SearchOpts {
  query: string;
  regex: boolean;
  caseSensitive: boolean;
  wholeWord: boolean;
  include: string;
  exclude: string;
}

/**
 * One glob of the include/exclude fields as git pathspecs, the way an editor reads them: `*.ts` matches at any depth,
 * `src` is a folder or a file name, a trailing `/` means a folder. Anything that could leave the repository is refused.
 */
export function globSpecs(glob: string): string[] {
  const g = glob.trim().replace(/^\.\//, "");
  if (!g) return [];
  if (/[\0\r\n]/.test(g) || g.startsWith(":") || g.startsWith("/") || g.split("/").includes("..")) throw new Error(`invalid pattern: ${glob.trim().slice(0, 60)}`);
  const base = g.startsWith("**/") || g.includes("/") ? g : `**/${g}`;
  const folder = base.replace(/\/+$/, "");
  return g.endsWith("/") ? [`${folder}/**`] : [folder, `${folder}/**`];
}
export const globList = (s: string) => s.split(",").flatMap(globSpecs);

/** `git grep` arguments for a search. The pattern follows `-e`, the paths follow `--`: neither can be read as an option. */
export function grepArgs(o: SearchOpts): string[] {
  const include = globList(o.include).map((p) => `:(glob)${p}`);
  const exclude = globList(o.exclude).map((p) => `:(exclude,glob)${p}`);
  return ["grep", "--untracked", "-I", "-n", "-z", "--no-color", o.regex ? "-E" : "-F", ...(o.caseSensitive ? [] : ["-i"]), ...(o.wholeWord ? ["-w"] : []), "-e", o.query, "--", ...include, ...exclude];
}

/** Parse `git grep -n -z` output: `path NUL line NUL text LF`. */
export function parseGrep(out: string, qualify: (p: string) => string = (p) => p): SearchHit[] {
  const hits: SearchHit[] = [];
  for (const row of out.split("\n")) {
    if (!row) continue;
    const a = row.indexOf("\0");
    const b = a < 0 ? -1 : row.indexOf("\0", a + 1);
    if (a < 0 || b < 0) continue;
    const line = Number(row.slice(a + 1, b));
    if (!Number.isInteger(line)) continue;
    const text = row.slice(b + 1).replace(/\r$/, "");
    hits.push({ path: qualify(row.slice(0, a)), line, text: text.length > MAX_LINE ? `${text.slice(0, MAX_LINE)}…` : text });
  }
  return hits;
}

/** Search one checkout (tracked and untracked files, `.gitignore` respected). No match is not an error; a bad pattern comes back as one. */
export function searchCheckout(dir: string, o: SearchOpts, qualify?: (p: string) => string): Promise<{ hits: SearchHit[]; truncated: boolean; error?: string }> {
  let args: string[];
  try {
    args = grepArgs(o);
  } catch (e) {
    return Promise.resolve({ hits: [], truncated: false, error: e instanceof Error ? e.message : String(e) });
  }
  return new Promise((resolve) => {
    execFile("git", args, { cwd: dir, maxBuffer: 32 * 1024 * 1024, timeout: 15_000, env: { ...process.env, GIT_PAGER: "cat" } }, (err, stdout, stderr) => {
      const e = err as (Error & { code?: number | string; killed?: boolean }) | null;
      if (e && e.code !== 1 && !e.killed && !stdout) return resolve({ hits: [], truncated: false, error: String(stderr || e.message).replace(/^fatal: /, "").split("\n")[0] || "search failed" });
      const all = parseGrep(stdout, qualify);
      resolve({ hits: all.slice(0, MAX_HITS), truncated: all.length > MAX_HITS || !!e?.killed });
    });
  });
}
