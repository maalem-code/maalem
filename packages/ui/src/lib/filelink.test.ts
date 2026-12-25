import { describe, expect, it } from "vitest";
import { besideFile, parseFileLink, sessionFileOf } from "./filelink";

describe("parseFileLink", () => {
  it("reads a path and its line", () => {
    expect(parseFileLink("packages/ui/src/lib/fileicon.ts")).toEqual({ path: "packages/ui/src/lib/fileicon.ts" });
    expect(parseFileLink("src/a.ts:12")).toEqual({ path: "src/a.ts", line: 12 });
    expect(parseFileLink("main.ts:12")).toEqual({ path: "main.ts", line: 12 });
    expect(parseFileLink("src/a.ts:12:5")).toEqual({ path: "src/a.ts", line: 12 });
    expect(parseFileLink("src/a.ts:12-20")).toEqual({ path: "src/a.ts", line: 12 });
    expect(parseFileLink("src/a.ts#L12-L20")).toEqual({ path: "src/a.ts", line: 12 });
    expect(parseFileLink("docs/my%20file.md")).toEqual({ path: "docs/my file.md" });
    expect(parseFileLink("file:///w/a.ts")).toEqual({ path: "/w/a.ts" });
    expect(parseFileLink("C:\\w\\a.ts:3")).toEqual({ path: "C:\\w\\a.ts", line: 3 });
  });
  it("leaves the rest to the browser", () => {
    for (const h of ["https://example.com/a.ts:12", "mailto:a@example.com", "javascript:alert(1)", "data:text/html,x", "#top", "//example.com", "127.0.0.1:4317", "localhost:80", ""]) expect(parseFileLink(h), h).toBeUndefined();
  });
});

describe("besideFile", () => {
  it("starts from the document's folder", () => {
    expect(besideFile("docs/a/b.md", "../c.md")).toBe("docs/c.md");
    expect(besideFile("README.md", "docs/I18N.md")).toBe("docs/I18N.md");
    expect(besideFile("README.md", "../x")).toBeUndefined();
    expect(besideFile("README.md", "/etc/passwd")).toBeUndefined();
  });
});

describe("sessionFileOf", () => {
  const mount = (name: string) => ({ name, repoId: name, repo: `/repos/${name}`, worktree: `/w/s1/${name}`, branch: "b" });
  const one = { cwd: "/w/s1/app", mounts: [mount("app")] };
  const two = { cwd: "/w/s1", mounts: [mount("back"), mount("front")] };
  const files = ["README.md", "packages/ui/src/lib/a.ts", "packages/ui/src/b.ts", "packages/daemon/src/b.ts"];

  it("takes a relative path as it is", () => {
    expect(sessionFileOf("packages/ui/src/lib/a.ts", one, files)).toBe("packages/ui/src/lib/a.ts");
    expect(sessionFileOf("./README.md", one, files)).toBe("README.md");
  });
  it("finds an absolute path in the worktree or the repository", () => {
    expect(sessionFileOf("/w/s1/app/README.md", one, files)).toBe("README.md");
    expect(sessionFileOf("/repos/app/README.md", one, files)).toBe("README.md");
    expect(sessionFileOf("/w/s1/front/src/a.ts", two)).toBe("front/src/a.ts");
  });
  it("refuses what is not a file of the session", () => {
    expect(sessionFileOf("/etc/passwd", one, files)).toBeUndefined();
    expect(sessionFileOf("/w/s1/app-other/a.ts", one, files)).toBeUndefined();
    expect(sessionFileOf("../secret", one, files)).toBeUndefined();
    expect(sessionFileOf("/w/s1/app/../x", one, files)).toBeUndefined();
    expect(sessionFileOf("packages/ui", one, files)).toBeUndefined();
  });
  it("completes a path written from a subfolder, when only one file fits", () => {
    expect(sessionFileOf("src/lib/a.ts", one, files)).toBe("packages/ui/src/lib/a.ts");
    expect(sessionFileOf("src/b.ts", one, files)).toBe("src/b.ts");
    expect(sessionFileOf("src/a.ts", two, ["back/src/a.ts", "front/src/c.ts"])).toBe("back/src/a.ts");
  });
});
