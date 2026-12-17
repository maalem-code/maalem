import { describe, expect, it } from "vitest";
import { ancestors, buildTree, dirsWithChanges, flatten, fuzzy, highlightRuns, search } from "./filetree";

const paths = ["README.md", "src/app.ts", "src/components/Button.vue", "src/components/Card.vue", "src/lib/util.ts", "docs/a/b/c/deep.md", "package.json"];

describe("buildTree", () => {
  const tree = buildTree(paths, { "src/lib/util.ts": "M", "docs/a/b/c/deep.md": "A" });
  it("puts directories before files, alphabetically", () => {
    expect(tree.map((n) => n.name)).toEqual(["docs/a/b/c", "src", "package.json", "README.md"]);
  });
  it("merges single-child directory chains and keeps the last directory's path", () => {
    expect(tree[0]).toMatchObject({ name: "docs/a/b/c", path: "docs/a/b/c", dir: true });
    expect(tree[0]!.children.map((c) => c.path)).toEqual(["docs/a/b/c/deep.md"]);
  });
  it("counts changes up the tree", () => {
    const src = tree.find((n) => n.name === "src")!;
    expect(src.changes).toBe(1);
    expect(tree[0]!.changes).toBe(1);
    expect(tree.find((n) => n.name === "package.json")!.changes).toBe(0);
  });
  it("handles an empty list and a single root file", () => {
    expect(buildTree([])).toEqual([]);
    expect(buildTree(["a.txt"]).map((n) => n.path)).toEqual(["a.txt"]);
  });
  it("sorts numerically-aware", () => {
    expect(buildTree(["f10.txt", "f2.txt"]).map((n) => n.name)).toEqual(["f2.txt", "f10.txt"]);
  });
});

describe("flatten, ancestors, dirsWithChanges", () => {
  const tree = buildTree(paths, { "src/lib/util.ts": "M" });
  it("shows only the first level when nothing is expanded", () => {
    expect(flatten(tree, new Set()).map((r) => r.node.name)).toEqual(["docs/a/b/c", "src", "package.json", "README.md"]);
  });
  it("opens the expanded directories with their depth", () => {
    const rows = flatten(tree, new Set(["src"]));
    expect(rows.filter((r) => r.depth === 1).map((r) => r.node.name)).toEqual(["components", "lib", "app.ts"]);
  });
  it("onlyChanged keeps changed files and their directories, all open", () => {
    expect(flatten(tree, new Set(), true).map((r) => r.node.path)).toEqual(["src", "src/lib", "src/lib/util.ts"]);
  });
  it("ancestors lists the directories to open for a file", () => {
    expect(ancestors(tree, "src/components/Card.vue").sort()).toEqual(["src", "src/components"]);
    expect(ancestors(tree, "docs/a/b/c/deep.md")).toEqual(["docs/a/b/c"]);
    expect(ancestors(tree, "README.md")).toEqual([]);
    expect(ancestors(tree, "nope.txt")).toEqual([]);
  });
  it("dirsWithChanges", () => expect(dirsWithChanges(tree).sort()).toEqual(["src", "src/lib"]));
});

describe("fuzzy search", () => {
  it("matches subsequences, not other letters", () => {
    expect(fuzzy("btn", "src/components/Button.vue")).not.toBeNull();
    expect(fuzzy("xyz", "src/app.ts")).toBeNull();
    expect(fuzzy("", "a")).toBeNull();
  });
  it("is case-insensitive and ignores spaces", () => {
    expect(fuzzy("BUTTON", "src/Button.vue")).not.toBeNull();
    expect(fuzzy("src btn", "src/Button.vue")).not.toBeNull();
  });
  it("ranks file-name hits above directory hits", () => {
    const r = search("util", ["src/utilities/index.ts", "src/lib/util.ts", "other/readme.md"]);
    expect(r.map((m) => m.path)).toEqual(["src/lib/util.ts", "src/utilities/index.ts"]);
  });
  it("prefers a prefix of the name and shorter paths", () => {
    const r = search("app", ["src/zapp.ts", "src/app.ts", "src/deep/er/app.ts"]);
    expect(r[0]!.path).toBe("src/app.ts");
    expect(r.at(-1)!.path).toBe("src/zapp.ts");
  });
  it("prefers consecutive characters and camel-case initials", () => {
    const r = search("bc", ["src/BigCat.ts", "src/bonecat.ts", "src/abxc.ts"]);
    expect(r[0]!.path).toBe("src/BigCat.ts");
  });
  it("respects the limit", () => {
    expect(search("a", Array.from({ length: 500 }, (_, i) => `a${i}`), 50)).toHaveLength(50);
  });
  it("highlight runs cover the whole path and mark the hits", () => {
    const m = fuzzy("bt", "src/Button.vue")!;
    const runs = highlightRuns(m.path, m.hits);
    expect(runs.map((r) => r.text).join("")).toBe("src/Button.vue");
    expect(runs.filter((r) => r.hit).map((r) => r.text).join("")).toBe("Bt");
  });
});
