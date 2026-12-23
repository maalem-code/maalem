import { describe, expect, it } from "vitest";
import { fileDiffOf } from "./diff";

const chunk = (p: string, line: string) => `diff --git a/${p} b/${p}\n--- a/${p}\n+++ b/${p}\n@@ -1 +1 @@\n+${line}\n`;
const diff = chunk("src/a.ts", "one") + chunk("src/b.ts", "two");

describe("fileDiffOf", () => {
  it("finds a file, by its repository when there are several", () => {
    expect(fileDiffOf([{ mount: "api", diff }], "src/b.ts")).toBe(chunk("src/b.ts", "two"));
    expect(fileDiffOf([{ mount: "api", diff }, { mount: "web", diff: chunk("src/a.ts", "web") }], "web/src/a.ts")).toBe(chunk("src/a.ts", "web"));
  });
  it("is empty for a file that did not change or a repository that is not there", () => {
    expect(fileDiffOf([{ mount: "api", diff }], "src/c.ts")).toBe("");
    expect(fileDiffOf([{ mount: "api", diff }, { mount: "web", diff }], "x/src/a.ts")).toBe("");
    expect(fileDiffOf([], "a")).toBe("");
  });
});
