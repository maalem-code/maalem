import { describe, expect, it } from "vitest";
import { parseDiff } from "./diff";
import { ALL, changedParts, diffRows, STEP, unfoldGap, type DiffRow } from "./diffrows";

// 40 lines; line 10 changed, two lines added after line 30 of the old file, line 35 of the old file removed
const old = Array.from({ length: 40 }, (_, i) => `l${i + 1}`);
const now = [...old.slice(0, 9), "TEN", ...old.slice(10, 30), "new1", "new2", ...old.slice(30, 34), ...old.slice(35)];
const content = [...now, ""];
const file = parseDiff(`diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -9,3 +9,3 @@\n l9\n-l10\n+TEN\n l11\n@@ -30,0 +31,2 @@\n+new1\n+new2\n@@ -35 +36,0 @@\n-l35\n`)[0]!;
const show = (rows: DiffRow[]) => rows.map((r) => (r.kind === "gap" ? `[${r.count ?? "?"}${r.up ? "↑" : ""}${r.down ? "↓" : ""}]` : `${r.line.oldNo ?? ""}:${r.line.newNo ?? ""} ${r.line.text}`));

describe("diffRows", () => {
  it("draws the changes, and gaps that say how much is hidden", () => {
    expect(show(diffRows(file, content, {}))).toEqual(["[8↑]", "9:9 l9", "10: l10", ":10 TEN", "11:11 l11", "[19↑↓]", ":31 new1", ":32 new2", "[4↑↓]", "35: l35", "[5↓]"]);
  });
  it("unfolds from either end with the numbers of both files, until nothing is hidden", () => {
    const rows = show(diffRows(file, content, { o12: { top: 2, bottom: 1 }, o36: { top: 1, bottom: 0 } }));
    expect(rows.slice(5, 9)).toEqual(["12:12 l12", "13:13 l13", "[16↑↓]", "30:30 l30"]);
    expect(rows.slice(-2)).toEqual(["36:37 l36", "[4↓]"]);
    expect(show(diffRows(file, content, { o12: { top: 15, bottom: 15 } })).filter((r) => r.startsWith("["))).toEqual(["[8↑]", "[4↑↓]", "[5↓]"]);
  });
  it("everything unfolded is the file, plus what was removed", () => {
    const rows = diffRows(file, content, {}, true);
    expect(rows.every((r) => r.kind === "line")).toBe(true);
    expect(rows.flatMap((r) => (r.kind === "line" && r.line.newNo ? [r.line.text] : []))).toEqual(now);
    expect(diffRows(file, content, Object.fromEntries(["o1", "o12", "o31", "o36"].map((k) => [k, { top: ALL, bottom: 0 }])))).toEqual(rows);
  });
  it("before the file is read the gaps are there; when it no longer matches they cannot be unfolded", () => {
    expect(show(diffRows(file, undefined, { o12: { top: 5, bottom: 0 } })).filter((r) => r.startsWith("["))).toEqual(["[8↑]", "[19↑↓]", "[4↑↓]", "[?↓]"]);
    expect(show(diffRows(file, content.map((l) => (l === "TEN" ? "ELEVEN" : l)), {})).filter((r) => r.startsWith("["))).toEqual(["[8]", "[19]", "[4]"]);
  });
  it("a file too large to read keeps its gaps, closed", () => {
    expect(show(diffRows(file, [""], {})).filter((r) => r.startsWith("["))).toEqual(["[8]", "[19]", "[4]", "[?]"]);
  });
  it("a checkout with Windows line ends still unfolds", () => {
    const rows = show(diffRows(file, content.map((l) => (l ? `${l}\r` : l)), { o1: { top: 2, bottom: 0 } }));
    expect(rows.slice(0, 2)).toEqual(["1:1 l1", "2:2 l2"]);
  });
  it("a new or deleted file is whole", () => {
    const added = parseDiff("diff --git a/y b/y\nnew file mode 100644\n--- /dev/null\n+++ b/y\n@@ -0,0 +1,2 @@\n+a\n+b\n")[0]!;
    expect(show(diffRows(added, undefined, {}))).toEqual([":1 a", ":2 b"]);
  });
});

describe("unfoldGap", () => {
  const gap = (count: number | undefined, up = true, down = true) => ({ kind: "gap", key: "g", id: "g", ...(count === undefined ? {} : { count }), up, down }) as const;
  it("opens a short gap at once and a long one next to the changes around it", () => {
    expect(unfoldGap(gap(30))).toEqual({ top: ALL, bottom: 0 });
    expect(unfoldGap(gap(500), { top: STEP, bottom: STEP })).toEqual({ top: STEP * 2, bottom: STEP * 2 });
    expect(unfoldGap(gap(500, true, false))).toEqual({ top: 0, bottom: STEP });
    expect(unfoldGap(gap(undefined, false, true))).toEqual({ top: STEP, bottom: 0 });
  });
});

describe("changedParts", () => {
  const lines = (...t: string[]) => t.map((x) => ({ type: x[0] === "-" ? "del" : x[0] === "+" ? "add" : "ctx", text: x.slice(1) }) as const);
  it("marks the words that changed, tabs counted as they are drawn", () => {
    const m = changedParts(lines("-\tprice := total * 2", "+\tprice := total * tax", " x"));
    expect([m.get(0), m.get(1)]).toEqual([{ from: 21, width: 1 }, { from: 21, width: 3 }]);
    expect(changedParts(lines("-const value40 = 40;", "+const value40 = 4000;")).get(1)).toEqual({ from: 16, width: 4 });
  });
  it("an added end marks only the new line; lines with little in common have no mark, one line that became several has its own", () => {
    expect([...changedParts(lines("-return a", "+return a, nil"))]).toEqual([[1, { from: 8, width: 5 }]]);
    expect(changedParts(lines("-return errors.New(x)", "+for i := range points {")).size).toBe(0);
    expect([...changedParts(lines("-total := 1", "+total := 2", "+other := 3"))]).toEqual([[0, { from: 9, width: 1 }], [1, { from: 9, width: 1 }]]);
  });
});
