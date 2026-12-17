import { describe, expect, it } from "bun:test";
import { layoutGraph } from "./graph.js";

const c = (hash: string, ...parents: string[]) => ({ hash, parents });
const cols = (cs: ReturnType<typeof c>[]) => layoutGraph(cs).rows.map((r) => r.col);

describe("commit graph layout", () => {
  it("keeps a linear history in one lane", () => {
    const g = layoutGraph([c("c", "b"), c("b", "a"), c("a")]);
    expect(g.rows.map((r) => r.col)).toEqual([0, 0, 0]);
    expect(g.lanes).toBe(1);
    // each row leads from the dot down to the next one
    expect(g.rows[0]!.segments).toEqual([{ x1: 0, y1: 0.5, x2: 0, y2: 1, lane: 0 }]);
    expect(g.rows[2]!.segments).toEqual([{ x1: 0, y1: 0, x2: 0, y2: 0.5, lane: 0 }]);
  });

  it("opens a lane for the second parent of a merge and closes it at the fork point", () => {
    // M merges A (first parent) and B; both come from R
    const g = layoutGraph([c("M", "A", "B"), c("A", "R"), c("B", "R"), c("R")]);
    expect(g.rows.map((r) => r.col)).toEqual([0, 0, 1, 0]);
    expect(g.lanes).toBe(2);
    // the merge draws two lines out of its dot
    expect(g.rows[0]!.segments.map((s) => [s.x2, s.y2])).toEqual([[0, 1], [1, 1]]);
    // B's line bends into R's lane on B's own row
    expect(g.rows[2]!.segments.some((s) => s.x1 === 1 && s.y1 === 0.5 && s.x2 === 0 && s.y2 === 1)).toBe(true);
  });

  it("puts independent branch tips in their own lanes, and never overlaps a busy lane", () => {
    // two tips X and Y on top of the same root, then a lone commit Z after they merged away
    expect(cols([c("X", "R"), c("Y", "R"), c("R")])).toEqual([0, 1, 0]);
    expect(cols([c("X", "R"), c("Y", "R"), c("R", "Q"), c("Z"), c("Q")])).toEqual([0, 1, 0, 1, 0]);
  });

  it("passes unrelated lanes through the row", () => {
    const g = layoutGraph([c("X", "R"), c("Y", "S"), c("R"), c("S")]);
    // row 1 (Y) has a through line for the lane waiting for R
    expect(g.rows[1]!.segments.some((s) => s.x1 === 0 && s.y1 === 0 && s.x2 === 0 && s.y2 === 1)).toBe(true);
  });

  it("handles an empty history and a truncated one (parents outside the page)", () => {
    expect(layoutGraph([])).toEqual({ rows: [], lanes: 1 });
    const g = layoutGraph([c("b", "a-not-loaded")]);
    expect(g.rows[0]!.segments).toEqual([{ x1: 0, y1: 0.5, x2: 0, y2: 1, lane: 0 }]);
  });
});
