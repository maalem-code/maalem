import type { ReviewComment } from "@maalem/protocol";
import { describe, expect, it } from "vitest";
import { parseDiff } from "./diff";
import { anchorComments, lineKey } from "./review";

const DIFF = `diff --git a/src/a.ts b/src/a.ts
index 1..2 100644
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,3 +1,4 @@
 const a = 1;
-const old = 2;
+const fresh = 2;
+const dup = 3;
 const dup = 3;
`;
const files = parseDiff(DIFF);
const c = (o: Partial<ReviewComment>): ReviewComment => ({
  id: "1", session: "s", path: "src/a.ts", side: "new", line: 2, lineText: "const fresh = 2;", text: "t", status: "open", createdAt: 1, ...o,
});
const idx = (text: string, type: string) => files[0]!.lines.findIndex((l) => l.text === text && l.type === type);

describe("anchorComments", () => {
  it("anchors exactly on same side, number and text", () => {
    const { at, orphans } = anchorComments(files, [c({})]);
    expect(orphans).toEqual([]);
    expect(at.get(lineKey("src/a.ts", idx("const fresh = 2;", "add")))![0]!.moved).toBe(false);
  });
  it("anchors deleted lines on the old side", () => {
    const { at } = anchorComments(files, [c({ side: "old", line: 2, lineText: "const old = 2;" })]);
    expect(at.has(lineKey("src/a.ts", idx("const old = 2;", "del")))).toBe(true);
  });
  it("re-anchors when lines moved and flags it", () => {
    const { at } = anchorComments(files, [c({ line: 40 })]);
    expect([...at.values()][0]![0]!.moved).toBe(true);
  });
  it("picks the nearest of several identical lines", () => {
    const { at } = anchorComments(files, [c({ line: 99, lineText: "const dup = 3;" })]);
    const hits = [...at.keys()];
    expect(hits).toHaveLength(1);
  });
  it("orphans a comment whose code changed or whose file left the diff", () => {
    const { at, orphans } = anchorComments(files, [c({ lineText: "const gone = 0;" }), c({ id: "2", path: "other.ts" })]);
    expect(at.size).toBe(0);
    expect(orphans.map((o) => o.id)).toEqual(["1", "2"]);
  });
  it("does not anchor a new-side comment on a deleted line", () => {
    const { orphans } = anchorComments(files, [c({ lineText: "const old = 2;" })]);
    expect(orphans).toHaveLength(1);
  });
});
