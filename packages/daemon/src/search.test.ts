import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { globSpecs, grepArgs, parseGrep, searchCheckout } from "./search.js";

const base = { regex: false, caseSensitive: false, wholeWord: false, include: "", exclude: "" };
let dir = "";
beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), "maalem-search-"));
  const g = (...a: string[]) => execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...a], { cwd: dir });
  g("init", "-q");
  mkdirSync(path.join(dir, "src"));
  mkdirSync(path.join(dir, "docs"));
  writeFileSync(path.join(dir, "src/a.ts"), "const Hello = 1;\nlet helloWorld = 2;\n");
  writeFileSync(path.join(dir, "docs/n.md"), "say hello\n");
  writeFileSync(path.join(dir, ".gitignore"), "ignored.txt\n");
  g("add", "-A");
  g("commit", "-qm", "init");
  writeFileSync(path.join(dir, "untracked.ts"), "hello again\n"); // untracked files are searched
  writeFileSync(path.join(dir, "ignored.txt"), "hello ignored\n"); // ignored ones are not
});
afterAll(() => rmSync(dir, { recursive: true }));

describe("search", () => {
  test("finds text in tracked and untracked files, not in ignored ones, case-insensitive by default", async () => {
    const r = await searchCheckout(dir, { ...base, query: "hello" });
    expect(r.error).toBeUndefined();
    expect(r.hits.map((h) => h.path).sort()).toEqual(["docs/n.md", "src/a.ts", "src/a.ts", "untracked.ts"]);
    expect(r.hits.find((h) => h.path === "src/a.ts" && h.line === 1)?.text).toBe("const Hello = 1;");
  });
  test("case, whole word, regex", async () => {
    expect((await searchCheckout(dir, { ...base, query: "Hello", caseSensitive: true })).hits.length).toBe(1);
    expect((await searchCheckout(dir, { ...base, query: "hello", wholeWord: true })).hits.map((h) => h.path).sort()).toEqual(["docs/n.md", "src/a.ts", "untracked.ts"]);
    expect((await searchCheckout(dir, { ...base, query: "hel+o\\w*", regex: true })).hits.length).toBe(4);
    expect((await searchCheckout(dir, { ...base, query: "a.b" })).hits.length).toBe(0); // literal by default: the dot is not a wildcard
  });
  test("include and exclude", async () => {
    expect((await searchCheckout(dir, { ...base, query: "hello", include: "*.md" })).hits.map((h) => h.path)).toEqual(["docs/n.md"]);
    expect((await searchCheckout(dir, { ...base, query: "hello", include: "src" })).hits.every((h) => h.path === "src/a.ts")).toBe(true);
    expect((await searchCheckout(dir, { ...base, query: "hello", exclude: "src/, *.md" })).hits.map((h) => h.path)).toEqual(["untracked.ts"]);
  });
  test("a bad regex or pattern is an error, not a crash; no match is empty", async () => {
    expect((await searchCheckout(dir, { ...base, query: "(", regex: true })).error).toBeTruthy();
    expect((await searchCheckout(dir, { ...base, query: "x", include: "../etc" })).error).toContain("invalid pattern");
    expect(await searchCheckout(dir, { ...base, query: "zzzz-nothing" })).toEqual({ hits: [], truncated: false });
  });
  test("a query that looks like an option is a pattern", async () => {
    expect((await searchCheckout(dir, { ...base, query: "--help" })).error).toBeUndefined();
  });
  test("paths can be qualified", async () => {
    expect((await searchCheckout(dir, { ...base, query: "say" }, (p) => `repo/${p}`)).hits[0]!.path).toBe("repo/docs/n.md");
  });
});

describe("helpers", () => {
  test("globs read like an editor", () => {
    expect(globSpecs("*.ts")).toEqual(["**/*.ts", "**/*.ts/**"]);
    expect(globSpecs("src/")).toEqual(["src/**"]);
    expect(globSpecs("src")).toEqual(["**/src", "**/src/**"]);
    expect(globSpecs("")).toEqual([]);
    expect(() => globSpecs(":(top)x")).toThrow();
    expect(() => globSpecs("/etc")).toThrow();
  });
  test("arguments keep the pattern after -e and the paths after --", () => {
    const a = grepArgs({ ...base, query: "-x", include: "a" });
    expect(a[a.indexOf("-e") + 1]).toBe("-x");
    expect(a.indexOf("--")).toBeGreaterThan(a.indexOf("-e"));
  });
  test("grep output is parsed", () => {
    expect(parseGrep("a.ts\u00001\u0000x\nb c.ts\u000012\u0000y:z\n")).toEqual([{ path: "a.ts", line: 1, text: "x" }, { path: "b c.ts", line: 12, text: "y:z" }]);
  });
});
