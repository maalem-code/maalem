import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createWorktree, diffAgainstBase, removeWorktree } from "./git.js";

describe("diffAgainstBase", () => {
  test("diffs asked at the same time all show the new files (git add -N must not run twice at once)", async () => {
    const repo = mkdtempSync(path.join(os.tmpdir(), "maalem-git-"));
    const g = (...a: string[]) => execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...a], { cwd: repo });
    g("init", "-q");
    writeFileSync(path.join(repo, "a.txt"), "a\n");
    g("add", ".");
    g("commit", "-q", "-m", "init");
    const wt = await createWorktree(repo, "difftest");
    try {
      for (let i = 0; i < 5; i++) writeFileSync(path.join(wt.dir, `new${i}.txt`), `file ${i}\n`);
      const diffs = await Promise.all(Array.from({ length: 12 }, () => diffAgainstBase(wt)));
      for (const d of diffs) for (let i = 0; i < 5; i++) expect(d).toContain(`new${i}.txt`);
    } finally {
      await removeWorktree(wt);
    }
  });
  test("a name with accents is written as it is, whatever the person's git settings: the page finds the file by it", async () => {
    const repo = mkdtempSync(path.join(os.tmpdir(), "maalem-git-"));
    const g = (...a: string[]) => execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...a], { cwd: repo });
    g("init", "-q");
    g("config", "diff.mnemonicPrefix", "true");
    g("commit", "-q", "--allow-empty", "-m", "init");
    const wt = await createWorktree(repo, "accents");
    try {
      writeFileSync(path.join(wt.dir, "démo.ts"), "a\n");
      expect(await diffAgainstBase(wt)).toContain("diff --git a/démo.ts b/démo.ts");
    } finally {
      await removeWorktree(wt);
    }
  });
});

describe("createWorktree", () => {
  test("begins at the commit asked for; one that cannot be made leaves no branch, and never removes another one's", async () => {
    const repo = mkdtempSync(path.join(os.tmpdir(), "maalem-git-"));
    const g = (...a: string[]) => execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...a], { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    g("init", "-q");
    g("commit", "-q", "--allow-empty", "-m", "one");
    const one = g("rev-parse", "HEAD");
    g("commit", "-q", "--allow-empty", "-m", "two");
    const dir = path.join(repo, "..", `${path.basename(repo)}-wt`);
    const wt = await createWorktree(repo, "first", dir, one);
    expect([wt.base, g("rev-parse", "maalem/first")]).toEqual([one, one]);
    await expect(createWorktree(repo, "first", `${dir}2`)).rejects.toThrow("already");
    await expect(createWorktree(repo, "second", dir)).rejects.toThrow("already");
    writeFileSync(path.join(repo, ".git/hooks/post-checkout"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    await expect(createWorktree(repo, "refused", `${dir}3`)).rejects.toThrow();
    expect(g("branch", "--list", "maalem/*")).toBe("+ maalem/first");
    expect(g("worktree", "list").split("\n")).toHaveLength(2);
    await removeWorktree(wt);
  });
});
