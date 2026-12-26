import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { SessionEvent } from "@maalem/protocol";
import { git } from "./git.js";
import { reviewDiff } from "./review-diff.js";
import { changedBetween, keepTrees, takeSnapshot, treeDiff } from "./snapshots.js";

const root = mkdtempSync(path.join(os.tmpdir(), "maalem-snap-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const who = { GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
const write = (dir: string, file: string, text: string) => writeFileSync(path.join(dir, file), text);
const commit = async (dir: string, message: string, at?: string) => {
  await git(dir, ["add", "-A"]);
  await git(dir, ["commit", "-qm", message], { ...who, ...(at ? { GIT_COMMITTER_DATE: at } : {}) });
  return (await git(dir, ["rev-parse", "HEAD"])).trim();
};
async function repo(name: string) {
  const dir = path.join(root, name);
  await git(root, ["init", "-q", "-b", "main", dir]);
  write(dir, "a.txt", "one\n");
  write(dir, "gone.txt", "bye\n");
  write(dir, ".gitignore", "secret\n");
  return { dir, base: await commit(dir, "init") };
}

describe("snapshots", () => {
  test("says what changed, however it was written, without touching the index", async () => {
    const { dir } = await repo("plain");
    const before = await takeSnapshot(dir);
    write(dir, "a.txt", "one\ntwo\n");
    write(dir, "new.txt", "hello\n");
    write(dir, "secret", "no\n");
    unlinkSync(path.join(dir, "gone.txt"));
    const after = await takeSnapshot(dir);
    expect(await changedBetween(dir, before, after)).toEqual([
      { path: "a.txt", status: "M", adds: 1, dels: 0 },
      { path: "gone.txt", status: "D", adds: 0, dels: 1 },
      { path: "new.txt", status: "A", adds: 1, dels: 0 },
    ]);
    expect(await git(dir, ["diff", "--cached", "--name-only"])).toBe("");
    await keepTrees(dir, "s1", [before.tree, after.tree]);
    await git(dir, ["gc", "-q", "--prune=now"]);
    expect(await treeDiff(dir, before.tree, after.tree)).toContain("+two");
  });

  test("marks the files that only came with older commits of another branch", async () => {
    const { dir } = await repo("incoming");
    await git(dir, ["checkout", "-qb", "work"]);
    await git(dir, ["checkout", "-q", "main"]);
    write(dir, "theirs.txt", "from main\n");
    await commit(dir, "theirs", "2020-01-01T00:00:00Z");
    await git(dir, ["checkout", "-q", "work"]);
    const before = await takeSnapshot(dir);
    await git(dir, ["merge", "-q", "--no-edit", "main"], who);
    write(dir, "mine.txt", "mine\n");
    const files = await changedBetween(dir, before, await takeSnapshot(dir));
    expect(files.map((f) => [f.path, !!f.incoming])).toEqual([["mine.txt", false], ["theirs.txt", true]]);
  });
});

describe("review scopes", () => {
  test("pending leaves out what the default branch has; turn and all keep their own range", async () => {
    const { dir, base } = await repo("scopes");
    await git(dir, ["checkout", "-qb", "maalem/x"]);
    write(dir, "done.txt", "delivered\n");
    await commit(dir, "delivered");
    await git(dir, ["checkout", "-q", "main"]);
    await git(dir, ["merge", "-q", "--squash", "maalem/x"], who);
    await commit(dir, "squashed delivery");
    await git(dir, ["checkout", "-q", "maalem/x"]);
    const before = await takeSnapshot(dir);
    write(dir, "wip.txt", "not yet\n");
    const after = await takeSnapshot(dir);
    const mounts = [{ name: "r", dir, repoRoot: dir, branch: "maalem/x", base }];
    const events: SessionEvent[] = [{ seq: 1, ts: 0, kind: "turn_changes", data: { parts: [{ mount: "r", from: before.tree, to: after.tree, files: [] }] } }];

    const pending = await reviewDiff(mounts, events, "pending");
    expect(pending.parts[0]!.diff).toContain("wip.txt");
    expect(pending.parts[0]!.diff).not.toContain("done.txt");
    expect(pending.commits.map((c) => [c.subject, c.onMain])).toEqual([["delivered", false]]);

    const all = await reviewDiff(mounts, events, "all");
    expect(all.parts[0]!.diff).toContain("done.txt");
    const turn = await reviewDiff(mounts, events, "turn", 1);
    expect(turn.parts[0]!.diff).toContain("wip.txt");
    expect(turn.parts[0]!.diff).not.toContain("done.txt");
    await expect(reviewDiff(mounts, events, "turn", 9)).rejects.toThrow();
  });
});
