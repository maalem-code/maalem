import { describe, expect, it } from "vitest";
import { parseDiff, splitHunks } from "./diff";
import { highlightDiffFile, highlightHtml, tokenize, vueSection } from "./highlight";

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

describe("a change in the middle of a Vue file", () => {
  const now = ["<script setup>", "/* a", "   long", "   note", "   here", "   end */", "const a = 1;", "const b = 22;", "const c = 3;", "</script>", "", "<template>", "  <p>{{ a }}</p>", "</template>", ""];
  const [file] = parseDiff(`diff --git a/x.vue b/x.vue
--- a/x.vue
+++ b/x.vue
@@ -7,3 +7,3 @@
 const a = 1;
-const b = 2;
+const b = 22;
 const c = 3;
`);
  const colours = (t: { color?: string }[] | null | undefined) => new Set((t ?? []).map((x) => x.color)).size;
  const text = (t: { content: string }[] | null | undefined) => (t ?? []).map((x) => x.content).join("");

  it("is coloured from the whole file, on both sides", async () => {
    const t = await highlightDiffFile(file!, now.join("\n"));
    expect(t).toHaveLength(file!.lines.length);
    file!.lines.forEach((l, i) => { if (l.type !== "hunk") { expect(text(t[i])).toBe(l.text); expect(colours(t[i])).toBeGreaterThan(1); } });
  }, 20_000);
  it("is coloured without the file, or when the file has moved on", async () => {
    for (const content of [undefined, "", "something else"]) {
      const t = await highlightDiffFile(file!, content);
      file!.lines.forEach((l, i) => { if (l.type !== "hunk") { expect(text(t[i])).toBe(l.text); expect(colours(t[i])).toBeGreaterThan(1); } });
    }
  }, 20_000);
  it("keeps removed lines in place around several changes", async () => {
    const [f] = parseDiff(`diff --git a/a.ts b/a.ts
--- a/a.ts
+++ b/a.ts
@@ -1,2 +0,0 @@
-const gone = 0;
-const too = 0;
@@ -5,2 +3,3 @@
 const c = 3;
-const d = 4;
+const d = 5;
+const e = 6;
`);
    const t = await highlightDiffFile(f!, "const a = 1;\nconst b = 2;\nconst c = 3;\nconst d = 5;\nconst e = 6;\n");
    f!.lines.forEach((l, i) => l.type !== "hunk" && expect(text(t[i])).toBe(l.text));
  }, 20_000);
  it("guesses the section a piece comes from", () => {
    expect(vueSection(["const a = 1;", "watch(a, () => {"])).toContain("<script");
    expect(vueSection(["  <div>", '    <p v-if="a">x</p>'])).toBe("<template>");
    expect(vueSection(["  color: red;", "}", ".a {"])).toBe("<style>");
    expect(vueSection(["  </div>", "</template>"])).toBe("<template>");
    expect(vueSection(["<script setup>", "const a = 1;"])).toBe("");
  });
});

// a regular expression of the Go grammar took half a minute on this comment, with the page frozen, when run by JavaScript's own engine
it("colours a Go comment that looks like a path without freezing", async () => {
  await tokenize("package a", "a.go"); // the grammar is loaded
  const started = performance.now();
  const lines = await tokenize("package a\n\ntype A struct {\n\t// oci:.artifacts/prod/{{ .Component }}.oci, relative to the stack file.\n\tB string\n}\n", "a.go");
  expect(lines?.[3]?.at(-1)?.color).toBeTruthy();
  expect(performance.now() - started).toBeLessThan(1000);
}, 60_000);
