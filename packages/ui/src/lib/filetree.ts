export type Change = "A" | "M";

export interface TreeNode {
  /** Display name; single-child directory chains are merged ("src/components"). */
  name: string;
  /** Full path (for a merged chain: of its last directory). */
  path: string;
  dir: boolean;
  children: TreeNode[];
  /** Files below (or this file) that changed since the session started. */
  changes: number;
  change?: Change;
}

/** One for all: making a comparison from scratch for every pair is most of the work in a large tree. */
const byName = new Intl.Collator(undefined, { numeric: true });
/** Build a tree from sorted-or-not paths. Directories first, then files, both alphabetical. */
export function buildTree(paths: string[], changed: Record<string, Change> = {}): TreeNode[] {
  const root: TreeNode = { name: "", path: "", dir: true, children: [], changes: 0 };
  const dirs = new Map<string, TreeNode>([["", root]]);
  for (const p of paths) {
    const parts = p.split("/");
    let parent = root;
    for (let i = 0; i < parts.length - 1; i++) {
      const dp = parts.slice(0, i + 1).join("/");
      let d = dirs.get(dp);
      if (!d) {
        d = { name: parts[i]!, path: dp, dir: true, children: [], changes: 0 };
        dirs.set(dp, d);
        parent.children.push(d);
      }
      parent = d;
    }
    const c = changed[p];
    parent.children.push({ name: parts.at(-1)!, path: p, dir: false, children: [], changes: c ? 1 : 0, ...(c ? { change: c } : {}) });
  }
  const finish = (n: TreeNode): TreeNode => {
    n.children = n.children.map(finish).sort((a, b) => Number(b.dir) - Number(a.dir) || byName.compare(a.name, b.name));
    n.changes = n.dir ? n.children.reduce((s, c) => s + c.changes, 0) : n.changes;
    // merge a directory whose only child is a directory
    while (n.dir && n.path !== "" && n.children.length === 1 && n.children[0]!.dir) {
      const only = n.children[0]!;
      n = { ...only, name: `${n.name}/${only.name}` };
    }
    return n;
  };
  return finish(root).children;
}

export interface Row {
  node: TreeNode;
  depth: number;
  open: boolean;
}

/** The visible rows, given which directories are expanded (by path). */
export function flatten(nodes: TreeNode[], expanded: ReadonlySet<string>, onlyChanged = false): Row[] {
  const out: Row[] = [];
  const walk = (list: TreeNode[], depth: number) => {
    for (const n of list) {
      if (onlyChanged && n.changes === 0) continue;
      const open = n.dir && (expanded.has(n.path) || onlyChanged);
      out.push({ node: n, depth, open });
      if (open) walk(n.children, depth + 1);
    }
  };
  walk(nodes, 0);
  return out;
}

/** Every directory path that has to be open for `file` to be visible (merged chains are keyed by their last directory). */
export function ancestors(nodes: TreeNode[], file: string): string[] {
  const out: string[] = [];
  const walk = (list: TreeNode[]): boolean => {
    for (const n of list) {
      if (!n.dir) {
        if (n.path === file) return true;
      } else if (file.startsWith(`${n.path}/`) && walk(n.children)) {
        out.push(n.path);
        return true;
      }
    }
    return false;
  };
  walk(nodes);
  return out;
}

/** Directories holding changes: what to open at first sight. */
export function dirsWithChanges(nodes: TreeNode[]): string[] {
  const out: string[] = [];
  const walk = (list: TreeNode[]) => {
    for (const n of list) if (n.dir && n.changes) (out.push(n.path), walk(n.children));
  };
  walk(nodes);
  return out;
}

export interface Match {
  path: string;
  score: number;
  /** Indices of the characters of `path` that matched, for highlighting. */
  hits: number[];
}

const SEP = /[/._\-\s]/;

/**
 * Subsequence match, scored like an editor's "go to file": consecutive characters, word starts and a hit inside the
 * file name count more; shorter paths win ties. No match -> null. Case-insensitive; spaces in the query are ignored.
 */
export function fuzzy(query: string, path: string): Match | null {
  const q = query.toLowerCase().replace(/\s+/g, "");
  if (!q) return null;
  const lower = path.toLowerCase();
  const base = path.lastIndexOf("/") + 1;
  // Prefer matching inside the file name: try it first, then the whole path.
  for (const from of base > 0 ? [base, 0] : [0]) {
    const hits: number[] = [];
    let score = 0;
    let at = from;
    let prev = -2;
    let ok = true;
    for (const ch of q) {
      const i = lower.indexOf(ch, at);
      if (i < 0) {
        ok = false;
        break;
      }
      hits.push(i);
      score += 1;
      if (i === prev + 1) score += 5; // consecutive
      if (i === 0 || SEP.test(path[i - 1]!) || (path[i - 1]! === path[i - 1]!.toLowerCase() && path[i] !== path[i]!.toLowerCase())) score += 4; // word start / camelCase
      if (i >= base) score += 2; // inside the file name
      prev = i;
      at = i + 1;
    }
    if (ok) {
      if (lower.slice(base).includes(q)) score += 15; // the whole query is a substring of the name
      if (lower.slice(base).startsWith(q)) score += 10;
      return { path, score: score - path.length * 0.05, hits };
    }
  }
  return null;
}

export function search(query: string, paths: string[], limit = 200): Match[] {
  const out: Match[] = [];
  for (const p of paths) {
    const m = fuzzy(query, p);
    if (m) out.push(m);
  }
  return out.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path)).slice(0, limit);
}

/** Split a path into runs for rendering, marking the matched characters. */
export function highlightRuns(path: string, hits: number[]): { text: string; hit: boolean }[] {
  const set = new Set(hits);
  const runs: { text: string; hit: boolean }[] = [];
  for (let i = 0; i < path.length; i++) {
    const hit = set.has(i);
    const last = runs.at(-1);
    if (last && last.hit === hit) last.text += path[i];
    else runs.push({ text: path[i]!, hit });
  }
  return runs;
}
