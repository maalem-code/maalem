import { describe, expect, test } from "bun:test";
import type { ReviewComment } from "@maalem/protocol";
import { formatReview } from "./review.js";
import { Store } from "./store.js";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const c = (o: Partial<ReviewComment>): ReviewComment => ({
  id: "1", session: "s", path: "src/a.ts", side: "new", line: 3, lineText: "return 1;", text: "why 1?", status: "open", createdAt: 1, ...o,
});

describe("formatReview", () => {
  test("groups by file, sorts by line and quotes the code", () => {
    const out = formatReview([c({ id: "2", path: "b.ts", line: 9 }), c({ line: 7, text: "late" }), c({ id: "3", line: 2, text: "early" })]);
    expect(out.indexOf("## b.ts")).toBeLessThan(out.indexOf("## src/a.ts"));
    expect(out.indexOf("early")).toBeLessThan(out.indexOf("late"));
    expect(out).toContain("return 1;");
  });
  test("flags deleted lines and includes the general remark", () => {
    const out = formatReview([c({ side: "old", line: 4 })], "Overall: keep it small.");
    expect(out).toContain("previous version (deleted line)");
    expect(out).toContain("Overall: keep it small.");
  });
  test("longer fence when the quoted line has backticks; multi-line comments indented", () => {
    expect(formatReview([c({ lineText: "const s = ```x```;" })])).toContain("~~~~");
    expect(formatReview([c({ text: "a\nb" })])).toContain("→ a\n    b");
  });
});

describe("comment persistence", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "maalem-test-"));
  let store = new Store(dir);
  const now = Date.now();
  store.sessions.insertSession({ id: "s", repo_root: "/r", worktree_dir: "/w", branch: "b", base: "x", title: "", state: "idle", acp_session_id: null, mode: null, created_at: now, updated_at: now, cwd: null, task_id: null });
  store.sessions.insertSession({ id: "other", repo_root: "/r", worktree_dir: "/w2", branch: "b2", base: "x", title: "", state: "idle", acp_session_id: null, mode: null, created_at: now, updated_at: now, cwd: null, task_id: null });

  test("round-trips and survives reopening the database", () => {
    store.comments.insertComment(c({ id: "a" }));
    store.comments.insertComment(c({ id: "b", side: "old", line: 5, createdAt: 2 }));
    expect(store.comments.listComments("s").map((x) => x.id)).toEqual(["a", "b"]);
    store.close();
    store = new Store(dir);
    expect(store.comments.listComments("s")).toHaveLength(2);
  });
  test("status changes are scoped to the session and sent_at is set", () => {
    const s = store;
    expect(s.comments.setCommentStatus("other", ["a"], "resolved")).toBe(0); // wrong session: untouched
    expect(s.comments.setCommentStatus("s", ["a"], "sent")).toBe(1);
    const a = s.comments.listComments("s").find((x) => x.id === "a")!;
    expect(a.status).toBe("sent");
    expect(a.sentAt).toBeGreaterThan(0);
    s.comments.setCommentStatus("s", ["a"], "resolved");
    expect(s.comments.listComments("s").find((x) => x.id === "a")!.sentAt).toBe(a.sentAt); // kept
  });
  test("deleting a session removes its comments", () => {
    const s = store;
    s.sessions.deleteSession("s");
    expect(s.comments.listComments("s")).toHaveLength(0);
    s.close();
    rmSync(dir, { recursive: true, force: true });
  });
});
