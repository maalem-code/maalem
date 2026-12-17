/**
 * Lane layout of a commit graph (the "git log --graph" picture), as data the UI can draw with SVG.
 * Input: commits newest first, children before their parents (git's --date-order guarantees it).
 */

export interface GraphInput {
  hash: string;
  parents: string[];
}

/** A line inside one row, in a box of `lanes` columns wide and 1 row high; y is 0 (top), 0.5 (the dot) or 1 (bottom). */
export interface Segment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  /** Lane whose colour the line takes. */
  lane: number;
}

export interface GraphRow {
  /** Column of the commit's dot. */
  col: number;
  segments: Segment[];
}

export interface Graph {
  rows: GraphRow[];
  /** Widest row, in lanes. */
  lanes: number;
}

export function layoutGraph(commits: GraphInput[]): Graph {
  // lanes[i] = the hash the lane is waiting for (the next commit down that line), or null when free
  let lanes: (string | null)[] = [];
  const rows: GraphRow[] = [];
  let width = 1;

  for (const c of commits) {
    const before = lanes.slice();
    // every lane waiting for this commit converges on its dot; the leftmost one hosts it
    const waiting = before.flatMap((h, i) => (h === c.hash ? [i] : []));
    let col = waiting[0] ?? -1;
    if (col === -1) {
      col = before.indexOf(null);
      if (col === -1) col = before.length;
    }
    const after = before.slice();
    while (after.length <= col) after.push(null);
    for (const i of waiting) after[i] = null;

    const segments: Segment[] = [];
    // lanes passing by
    before.forEach((h, i) => {
      if (h !== null && h !== c.hash) segments.push({ x1: i, y1: 0, x2: i, y2: 1, lane: i });
    });
    // lanes ending here
    for (const i of waiting) segments.push({ x1: i, y1: 0, x2: col, y2: 0.5, lane: i });

    // parents: the first one continues in the commit's own lane, the others join or open a lane
    c.parents.forEach((p, k) => {
      let target = after.indexOf(p);
      if (target === -1) {
        if (k === 0) target = col;
        else {
          target = after.indexOf(null);
          if (target === -1) target = after.length;
        }
        while (after.length <= target) after.push(null);
        after[target] = p;
      }
      segments.push({ x1: col, y1: 0.5, x2: target, y2: 1, lane: target });
    });

    while (after.length && after[after.length - 1] === null) after.pop();
    width = Math.max(width, before.length, after.length, col + 1);
    rows.push({ col, segments });
    lanes = after;
  }
  return { rows, lanes: width };
}
