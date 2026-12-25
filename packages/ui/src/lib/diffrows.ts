import type { DiffFile, DiffLine } from "./diff";

/** What is drawn of a changed file: its changed lines, and between them the lines left out, which one can unfold. */
export type DiffRow =
  | { kind: "line"; key: string; line: DiffLine; /** Its place in `file.lines`; none for an unfolded line. */ at?: number }
  | { kind: "gap"; key: string; id: string; /** Lines still hidden; unknown after the last change until the file is read. */ count?: number; up: boolean; down: boolean };
/** Lines unfolded in each gap, from its top and from its bottom. */
export type Unfolded = Record<string, { top: number; bottom: number }>;
export const ALL = Number.MAX_SAFE_INTEGER;
/** One click opens a gap this long at once; a longer one opens by this much next to each change around it. */
export const STEP = 60;
export function unfoldGap(r: Extract<DiffRow, { kind: "gap" }>, now: { top: number; bottom: number } = { top: 0, bottom: 0 }): { top: number; bottom: number } {
  if (r.count !== undefined && r.count <= STEP * 1.5) return { top: ALL, bottom: 0 };
  return { top: now.top + (r.down ? STEP : 0), bottom: now.bottom + (r.up ? STEP : 0) };
}

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))?/;
/** First and last line of a side of a hunk; an empty side sits after the line the header names. */
const side = (start: string, count: string | undefined) => {
  const n = count === undefined ? 1 : Number(count);
  const first = n ? Number(start) : Number(start) + 1;
  return { first, last: first + n - 1 };
};

/** The first line of the new file a hunk covers. */
export const hunkStart = (header: string): number | undefined => {
  const m = HUNK.exec(header);
  return m ? side(m[3]!, m[4]).first : undefined;
};

/** Without the carriage return a Windows checkout may have and its diff not. */
const bare = (l: string | undefined) => (l?.endsWith("\r") ? l.slice(0, -1) : l);

/** Does the file read still match the diff? It may have changed in between: lines unfolded from it would then be the wrong ones. */
export const matches = (file: DiffFile, content: string[]) => file.lines.every((l) => l.newNo === undefined || bare(content[l.newNo - 1]) === bare(l.text));

/**
 * `content` = the lines of the file as it is now (none while it is not read: the gaps are there, nothing in them yet).
 * A gap is named after its first line in the old file, which does not move while the agent goes on changing the new one.
 */
export function diffRows(file: DiffFile, content: string[] | undefined, unfolded: Unfolded, all = false): DiffRow[] {
  const whole = file.status === "added" || file.status === "deleted";
  const usable = content && matches(file, content) ? content : undefined;
  const stale = !!content && !usable;
  const rows: DiffRow[] = [];
  let next = { old: 1, new: 1 }; // the first line after what was drawn so far

  const gap = (to: number | undefined, where: "first" | "middle" | "last") => {
    const count = to === undefined ? undefined : to - next.new + 1;
    if (count !== undefined && count <= 0) return;
    const id = `o${next.old}`;
    const asked = all ? { top: ALL, bottom: 0 } : (unfolded[id] ?? { top: 0, bottom: 0 });
    const line = (n: number) => rows.push({ kind: "line", key: `n${n}`, line: { type: "ctx", text: bare(usable![n - 1])!, oldNo: next.old + (n - next.new), newNo: n } });
    const top = usable && count ? Math.min(asked.top, count) : 0;
    const bottom = usable && count ? Math.min(asked.bottom, count - top) : 0;
    for (let i = 0; i < top; i++) line(next.new + i);
    if (count === undefined || top + bottom < count) rows.push({ kind: "gap", key: id, id, ...(count === undefined ? {} : { count: count - top - bottom }), up: !stale && where !== "last", down: !stale && where !== "first" });
    for (let i = bottom; i > 0; i--) line(to! - i + 1);
  };

  let seen = false;
  file.lines.forEach((l, at) => {
    if (l.type !== "hunk") return void rows.push({ kind: "line", key: `d${at}`, line: l, at });
    const m = HUNK.exec(l.text);
    if (!m || whole) return;
    const [o, n] = [side(m[1]!, m[2]), side(m[3]!, m[4])];
    gap(n.first - 1, seen ? "middle" : "first");
    next = { old: o.last + 1, new: n.last + 1 };
    seen = true;
  });
  const unread = content?.length === 1 && !content[0]; // too large: there is more, which cannot be shown
  if (seen) gap(usable ? lastLine(usable) : stale && !unread ? next.new - 1 : undefined, "last");
  return rows;
}
/** A final newline is the end of the last line, not one more. */
const lastLine = (content: string[]) => (content[content.length - 1] === "" ? content.length - 1 : content.length);

/** Which part of a line really changed, in columns (a tab goes to the next stop): start, and width. */
export interface Mark { from: number; width: number }
export const TAB = 4;
const column = (text: string, end: number) => {
  let c = 0;
  for (let i = 0; i < end; i++) c += text[i] === "\t" ? TAB - (c % TAB) : 1;
  return c;
};
const WORD = /[\p{L}\p{N}_]/u;

/**
 * A changed line is often one word: the lines removed are compared with the ones added in their place, in order. Marks are
 * by place in `file.lines`; a pair with little in common has none, the whole line changed.
 */
export function changedParts(lines: DiffLine[]): Map<number, Mark> {
  const marks = new Map<number, Mark>();
  for (let i = 0; i < lines.length; ) {
    if (lines[i]!.type !== "del") { i++; continue; }
    let d = i;
    while (lines[d]?.type === "del") d++;
    let a = d;
    while (lines[a]?.type === "add") a++;
    for (let k = 0; k < Math.min(d - i, a - d); k++) {
      const [x, y] = [lines[i + k]!.text, lines[d + k]!.text];
      const max = Math.min(x.length, y.length);
      let p = 0;
      while (p < max && x[p] === y[p]) p++;
      let q = 0;
      while (q < max - p && x[x.length - 1 - q] === y[y.length - 1 - q]) q++;
      // whole words, not the letters two words happen to share
      while (p > 0 && WORD.test(x[p - 1]!) && (WORD.test(x[p] ?? "") || WORD.test(y[p] ?? ""))) p--;
      while (q > 0 && WORD.test(x[x.length - q]!) && (WORD.test(x[x.length - q - 1] ?? "") || WORD.test(y[y.length - q - 1] ?? ""))) q--;
      const common = x.slice(0, p).trim().length + x.slice(x.length - q).trim().length;
      if (common * 3 < Math.max(x.trim().length, y.trim().length)) continue;
      for (const [at, t] of [[i + k, x], [d + k, y]] as const) {
        const [from, to] = [column(t, p), column(t, t.length - q)];
        if (to > from) marks.set(at, { from, width: to - from });
      }
    }
    i = Math.max(a, i + 1);
  }
  return marks;
}
