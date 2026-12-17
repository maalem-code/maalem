import { execFile } from "node:child_process";

/** Read-only git access and the parsers of its output. Nothing here writes to a repository. */

export interface Ref {
  name: string;
  kind: "head" | "branch" | "remote" | "tag";
  /** HEAD points at this branch. */
  current?: boolean;
}

export interface Commit {
  hash: string;
  parents: string[];
  author: string;
  email: string;
  /** Unix seconds. */
  time: number;
  refs: Ref[];
  subject: string;
}

export interface FileStat {
  path: string;
  /** null for binary files. */
  adds: number | null;
  dels: number | null;
}

export interface BlameLine {
  line: number;
  hash: string;
  author: string;
  time: number;
  summary: string;
  text: string;
}

const US = "\x1f";
const RS = "\x1e";
export const LOG_FORMAT = `${RS}%H${US}%P${US}%an${US}%ae${US}%at${US}%D${US}%s`;

/** `%D` of git log: "HEAD -> main, origin/main, tag: v1, feature/x". */
export function parseRefs(decoration: string, remotes: string[]): Ref[] {
  const out: Ref[] = [];
  for (const raw of decoration.split(",").map((s) => s.trim()).filter(Boolean)) {
    if (raw === "HEAD") out.push({ name: "HEAD", kind: "head" });
    else if (raw.startsWith("HEAD -> ")) out.push({ name: raw.slice(8), kind: "branch", current: true });
    else if (raw.startsWith("tag: ")) out.push({ name: raw.slice(5), kind: "tag" });
    else if (remotes.some((r) => raw.startsWith(`${r}/`))) {
      if (!raw.endsWith("/HEAD")) out.push({ name: raw, kind: "remote" });
    } else out.push({ name: raw, kind: "branch" });
  }
  return out;
}

export function parseLog(output: string, remotes: string[]): Commit[] {
  return output
    .split(RS)
    .filter((r) => r.trim())
    .map((rec) => {
      const [hash = "", parents = "", author = "", email = "", at = "0", deco = "", ...subject] = rec.trim().split(US);
      return { hash, parents: parents.split(" ").filter(Boolean), author, email, time: Number(at), refs: parseRefs(deco, remotes), subject: subject.join(US) };
    });
}

/** `git show --numstat`: "12\t3\tpath", "-\t-\timage.png", and renames as "src/{a => b}/x.ts". */
export function parseNumstat(output: string): FileStat[] {
  const files: FileStat[] = [];
  for (const row of output.split("\n")) {
    const m = /^(\d+|-)\t(\d+|-)\t(.+)$/.exec(row);
    if (!m) continue;
    const num = (s: string) => (s === "-" ? null : Number(s));
    files.push({ path: newPath(m[3]!), adds: num(m[1]!), dels: num(m[2]!) });
  }
  return files;
}

/** The path after a rename: "src/{a => b}/x.ts" -> "src/b/x.ts", "a.ts => b.ts" -> "b.ts". */
export function newPath(p: string): string {
  const braces = /^(.*)\{(.*) => (.*)\}(.*)$/.exec(p);
  if (braces) return `${braces[1]}${braces[3]}${braces[4]}`.replace(/\/\//g, "/");
  const arrow = / => /.exec(p);
  return arrow ? p.slice(arrow.index + 4) : p;
}

/** `git blame --line-porcelain`: a header block per line (hash, author, author-time, summary, …) then "\t<text>". */
export function parseBlame(output: string): BlameLine[] {
  const lines: BlameLine[] = [];
  let cur: Partial<BlameLine> & { final?: number } = {};
  for (const row of output.split("\n")) {
    if (row.startsWith("\t")) {
      lines.push({ line: cur.final ?? lines.length + 1, hash: cur.hash ?? "", author: cur.author ?? "", time: cur.time ?? 0, summary: cur.summary ?? "", text: row.slice(1) });
      cur = {};
      continue;
    }
    const head = /^([0-9a-f]{40}) \d+ (\d+)/.exec(row);
    if (head) {
      cur = { hash: head[1]!, final: Number(head[2]) };
    } else if (row.startsWith("author ")) cur.author = row.slice(7);
    else if (row.startsWith("author-time ")) cur.time = Number(row.slice(12));
    else if (row.startsWith("summary ")) cur.summary = row.slice(8);
  }
  return lines;
}

export const isHash = (s: unknown): s is string => typeof s === "string" && /^[0-9a-f]{7,40}$/.test(s);

const MAX_BUFFER = 32 * 1024 * 1024;

/** Run git in a repository. Config can run programs (textconv, external diff, pager): all of that is off. */
export function git(cwd: string, args: string[], opts: { maxBytes?: number } = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      "git",
      ["-c", "core.quotepath=off", "-c", "core.pager=cat", ...args],
      { cwd, maxBuffer: opts.maxBytes ?? MAX_BUFFER, timeout: 20_000, env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0", GIT_PAGER: "cat" } },
      (err, stdout, stderr) => {
        if (!err) return resolve(stdout);
        // output over the cap is not an error for the viewer: hand back what fits
        if ((err as { code?: string }).code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") return resolve(stdout);
        reject(new Error(String(stderr || err.message).trim().split("\n")[0]));
      },
    );
  });
}
