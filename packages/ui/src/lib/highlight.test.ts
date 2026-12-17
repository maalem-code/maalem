import { describe, expect, it } from "vitest";
import { parseDiff, splitHunks } from "./diff";
import { highlightDiffFile, highlightHtml, resolveLang, tokenize } from "./highlight";

const DIFF = `diff --git a/src/greet.ts b/src/greet.ts
new file mode 100644
index 0000000..1111111
--- /dev/null
+++ b/src/greet.ts
@@ -0,0 +1,3 @@
+export function greet(name: string) {
+  return \`hi \${name}\`;
+}
diff --git a/README.md b/README.md
index 2222222..3333333 100644
--- a/README.md
+++ b/README.md
@@ -1,2 +1,3 @@
 # demo
-old line
+new line
+another line
@@ -10,1 +11,1 @@
 tail
`;

describe("resolveLang", () => {
  it("maps paths and fence names", () => {
    expect(resolveLang("src/app.vue")).toBe("vue");
    expect(resolveLang("a/b/Dockerfile")).toBe("dockerfile");
    expect(resolveLang("ts")).toBe("typescript");
    expect(resolveLang("README.md")).toBe("markdown");
    expect(resolveLang("data.unknownext")).toBeNull();
    expect(resolveLang(undefined)).toBeNull();
  });
});

describe("parseDiff / splitHunks", () => {
  const files = parseDiff(DIFF);
  it("parses files, statuses and counts", () => {
    expect(files.map((f) => [f.path, f.status, f.adds, f.dels])).toEqual([
      ["src/greet.ts", "added", 3, 0],
      ["README.md", "modified", 2, 1],
    ]);
  });
  it("numbers lines", () => {
    const add = files[0]!.lines.filter((l) => l.type === "add");
    expect(add.map((l) => l.newNo)).toEqual([1, 2, 3]);
    const del = files[1]!.lines.find((l) => l.type === "del")!;
    expect(del.oldNo).toBe(2);
  });
  it("groups line indexes by hunk", () => {
    const hunks = splitHunks(files[1]!.lines);
    expect(hunks).toHaveLength(2);
    expect(hunks[0]!.map((i) => files[1]!.lines[i]!.type)).toEqual(["ctx", "del", "add", "add"]);
  });
});

describe("shiki", () => {
  it("tokenises TypeScript into several colours", async () => {
    const t = await tokenize("export const x: number = 1;", "typescript");
    expect(t).not.toBeNull();
    expect(new Set(t![0]!.map((tok) => tok.color)).size).toBeGreaterThan(2);
  }, 20_000);

  it("returns null for unknown languages instead of throwing", async () => {
    expect(await tokenize("whatever", null)).toBeNull();
    expect(await highlightHtml("whatever", "nope")).toBeNull();
  });

  it("escapes code in highlighted HTML", async () => {
    const html = await highlightHtml("<script>alert(1)</script>", "html");
    expect(html).not.toBeNull();
    expect(html).not.toContain("<script>");
  }, 20_000);

  it("aligns diff tokens with diff lines", async () => {
    const [ts] = parseDiff(DIFF);
    const toks = await highlightDiffFile(ts!);
    expect(toks).toHaveLength(ts!.lines.length);
    expect(toks[0]).toBeNull(); // hunk header
    const first = toks[1]!;
    expect(first.map((t) => t.content).join("")).toBe("export function greet(name: string) {");
  }, 20_000);
});
