import { describe, expect, test } from "bun:test";
import { WorktreeFiles, type Mount } from "./worktree-files.js";

const mount = (name: string, dir: string): Mount => ({ name, repoId: name, dir, repoRoot: `/repos/${name}`, branch: "b", base: "x" });

describe("WorktreeFiles paths", () => {
  const one = new WorktreeFiles([mount("app", "/s/app")], "/s/app");
  const many = new WorktreeFiles([mount("back", "/s/x/back"), mount("front", "/s/x/front")], "/s/x");

  test("the agent may touch its worktrees and nothing else", () => {
    expect(one.scoped("src/a.ts")).toBe("/s/app/src/a.ts");
    expect(one.scoped("/s/app/b")).toBe("/s/app/b");
    expect(() => one.scoped("../other/x")).toThrow("outside worktree");
    expect(() => one.scoped("/s/app-evil/x")).toThrow("outside worktree"); // a prefix is not a parent
    expect(many.scoped("front/x.ts")).toBe("/s/x/front/x.ts");
    expect(() => many.scoped("x.ts")).toThrow("outside worktree"); // the folder above the worktrees
  });
  test("a single repository has plain paths", () => {
    expect(one.locate("src/a.ts")).toMatchObject({ abs: "/s/app/src/a.ts" });
    expect(() => one.locate("../x")).toThrow("outside worktree");
  });
  test("several repositories are addressed as <repo>/<path>", () => {
    expect(many.locate("back/src/a.ts")).toMatchObject({ mount: { name: "back" }, abs: "/s/x/back/src/a.ts" });
    expect(() => many.locate("nope/a")).toThrow("unknown repository");
    expect(() => many.locate("back")).toThrow("unknown repository");
    expect(() => many.locate("back/../../etc/passwd")).toThrow("outside worktree");
  });
});
