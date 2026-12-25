import type { SessionSummary } from "@maalem/protocol";

/** A link an agent wrote to a file of the machine: `src/a.ts`, `src/a.ts:12`, `/abs/a.ts#L12`, `file:///abs/a.ts`. */
export interface FileLink { path: string; line?: number }

/** The file a link points at; undefined for a web address, an anchor or anything else a browser should handle (or refuse). */
export function parseFileLink(href: string): FileLink | undefined {
  let s = href.trim();
  if (!s || s.startsWith("#") || s.startsWith("?") || s.startsWith("//")) return undefined;
  if (/^file:\/\//i.test(s)) s = s.replace(/^file:\/\/(localhost)?/i, "").replace(/^\/([a-z]:)/i, "$1");
  // "main.ts:12" looks like a scheme, and "C:\a.ts" too; "127.0.0.1:80" is an address
  else if (/^[a-z][a-z0-9+.-]*:/i.test(s) && !/^[a-z]:[\\/]/i.test(s) && !/^[^:/]*\.[a-z][a-z0-9]*:\d+([:-]\d+)*$/i.test(s)) return undefined;
  else if (/^\d+(\.\d+){3}(:|\/|$)/.test(s)) return undefined;
  let line: number | undefined;
  const hash = s.indexOf("#");
  if (hash >= 0) {
    line = Number(/^#L?(\d+)/i.exec(s.slice(hash))?.[1]) || undefined;
    s = s.slice(0, hash);
  }
  const at = /:(\d+)(?:[:-]\d+)*$/.exec(s);
  if (at) {
    line = Number(at[1]) || undefined;
    s = s.slice(0, at.index);
  }
  try { s = decodeURIComponent(s); } catch { /* a "%" of the name itself */ }
  return s ? { path: s, ...(line ? { line } : {}) } : undefined;
}

/** "a/./b/../c" -> "a/c"; undefined when it climbs above its start. */
function normalize(p: string): string | undefined {
  const out: string[] = [];
  for (const part of p.split("/")) {
    if (!part || part === ".") continue;
    if (part !== "..") out.push(part);
    else if (!out.pop()) return undefined;
  }
  return out.join("/");
}

/** The path a document's relative link means; undefined when it leaves the repository's listing or is absolute. */
export const besideFile = (from: string, link: string): string | undefined =>
  link.startsWith("/") ? undefined : normalize(`${from.split("/").slice(0, -1).join("/")}/${link}`) || undefined;

type Place = Pick<SessionSummary, "cwd" | "mounts">;

/**
 * The path a session's file tab takes (`<repo>/<path>` when it has several repositories) for a link found in what its agent said.
 * undefined: not a file of the session. `files` is the session's listing, when it is known.
 */
export function sessionFileOf(link: string, session: Place, files: readonly string[] = []): string | undefined {
  const p = link.replace(/\\/g, "/");
  const multi = session.mounts.length > 1;
  let rel: string | undefined;
  if (/^(\/|[a-z]:\/)/i.test(p)) {
    // in a worktree, or in the repository itself: a session brought in from elsewhere names its former folder
    const roots = [...session.mounts.map((m) => [m.worktree, m.name]), ...session.mounts.map((m) => [m.repo, m.name])] as [string, string][];
    for (const [dir, name] of roots) {
      const root = dir.replace(/\\/g, "/").replace(/\/+$/, "") + "/";
      if (!p.startsWith(root)) continue;
      const inside = normalize(p.slice(root.length));
      rel = inside && (multi ? `${name}/${inside}` : inside);
      break;
    }
  } else rel = normalize(p);
  if (!rel) return undefined;
  if (!files.length || files.includes(rel)) return rel;
  if (files.some((f) => f.startsWith(`${rel}/`))) return undefined; // a folder
  // the agent may have written it from a folder it was working in
  const ends = files.filter((f) => f.endsWith(`/${rel}`));
  if (ends.length === 1) return ends[0];
  // not listed (ignored by git, just created): the daemon says whether it can be read
  return multi && !session.mounts.some((m) => rel!.startsWith(`${m.name}/`)) ? undefined : rel;
}
