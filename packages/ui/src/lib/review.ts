import type { ReviewComment } from "@maalem/protocol";
import type { DiffFile } from "./diff";

export interface Anchored {
  comment: ReviewComment;
  /** The line number changed since the comment was written, but the same code was found elsewhere. */
  moved: boolean;
}

export const lineKey = (path: string, lineIndex: number) => `${path}\0${lineIndex}`;

/**
 * Attach each comment to a line of the current diff. Exact match = same side, same number, same text.
 * Otherwise the same code on the same side is searched in that file (nearest line wins), and the comment
 * is flagged `moved`. No match (code changed or left the diff) -> orphan, listed separately.
 */
export function anchorComments(files: DiffFile[], comments: ReviewComment[]): { at: Map<string, Anchored[]>; orphans: ReviewComment[] } {
  const at = new Map<string, Anchored[]>();
  const orphans: ReviewComment[] = [];
  const byPath = new Map(files.map((f) => [f.path, f]));
  for (const c of comments) {
    const file = byPath.get(c.path);
    const no = (i: number) => {
      const l = file!.lines[i]!;
      if (c.side === "old") return l.type === "del" ? l.oldNo : undefined;
      return l.type === "add" || l.type === "ctx" ? l.newNo : undefined;
    };
    let best = -1;
    let moved = true;
    if (file) {
      let dist = Infinity;
      for (let i = 0; i < file.lines.length; i++) {
        const n = no(i);
        if (n === undefined || file.lines[i]!.text !== c.lineText) continue;
        if (n === c.line) {
          best = i;
          moved = false;
          break;
        }
        if (Math.abs(n - c.line) < dist) {
          dist = Math.abs(n - c.line);
          best = i;
        }
      }
    }
    if (best < 0) {
      orphans.push(c);
      continue;
    }
    const k = lineKey(c.path, best);
    at.set(k, [...(at.get(k) ?? []), { comment: c, moved }]);
  }
  return { at, orphans };
}
