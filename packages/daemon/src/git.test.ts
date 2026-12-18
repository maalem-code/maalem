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
});
