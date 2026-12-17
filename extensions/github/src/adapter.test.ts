import { describe, expect, it } from "bun:test";
import { countApprovals, githubAdapter, toCheck, toComments, toSummary, type Call } from "./adapter.js";

const pr = (over: object = {}) => ({ number: 7, title: "Fix it", user: { login: "ada" }, state: "open", draft: false, merged_at: null, head: { ref: "fix", sha: "abc123" }, base: { ref: "main" }, updated_at: "2026-01-02T10:00:00Z", html_url: "https://github.com/o/r/pull/7", body: "text", labels: [{ name: "bug" }], requested_reviewers: [{ login: "bob" }], mergeable: true, ...over });

/** A fake `gh api`: answers by path and records the calls. */
function fake(routes: Record<string, unknown>) {
  const calls: { method: string; path: string; body?: unknown; accept?: string }[] = [];
  const call: Call = async (_dir, method, path, opts) => {
    calls.push({ method, path, ...(opts?.body !== undefined ? { body: opts.body } : {}), ...(opts?.accept ? { accept: opts.accept } : {}) });
    const key = Object.keys(routes).find((k) => `${method} ${path}`.includes(k));
    if (!key) throw new Error(`unexpected ${method} ${path}`);
    const v = routes[key];
    return typeof v === "string" ? v : JSON.stringify(v);
  };
  return { call, calls };
}

describe("github mapping", () => {
  it("maps states", () => {
    expect(toSummary(pr()).state).toBe("open");
    expect(toSummary(pr({ state: "closed" })).state).toBe("closed");
    expect(toSummary(pr({ state: "closed", merged_at: "2026-01-03T00:00:00Z" })).state).toBe("merged");
    expect(toSummary(pr({ user: null })).author).toBe("ghost");
    expect(toSummary(pr()).updatedAt).toBe(Date.parse("2026-01-02T10:00:00Z"));
  });

  it("maps check runs", () => {
    expect(toCheck({ name: "a", status: "in_progress" }).status).toBe("pending");
    expect(toCheck({ name: "a", status: "completed", conclusion: "success" }).status).toBe("success");
    expect(toCheck({ name: "a", status: "completed", conclusion: "timed_out" }).status).toBe("failure");
    expect(toCheck({ name: "a", status: "completed", conclusion: "skipped" }).status).toBe("neutral");
  });

  it("merges comments, inline comments and reviews in time order; empty comment-only reviews are dropped", () => {
    const out = toComments(
      [{ id: 1, user: { login: "a" }, body: "general", created_at: "2026-01-01T10:00:02Z" }],
      [{ id: 2, user: { login: "b" }, body: "here", created_at: "2026-01-01T10:00:01Z", path: "x.ts", line: 4, side: "RIGHT" }, { id: 3, user: { login: "b" }, body: "old", created_at: "2026-01-01T10:00:00Z", path: "x.ts", original_line: 2, side: "LEFT" }],
      [{ id: 4, user: { login: "c" }, state: "APPROVED", body: "", submitted_at: "2026-01-01T10:00:03Z" }, { id: 5, user: { login: "c" }, state: "COMMENTED", body: "", submitted_at: "2026-01-01T10:00:04Z" }, { id: 6, user: { login: "d" }, state: "PENDING", body: "x" }],
    );
    expect(out.map((c) => c.id)).toEqual(["i3", "i2", "c1", "r4"]);
    expect(out[0]).toMatchObject({ kind: "inline", path: "x.ts", line: 2, side: "old" });
    expect(out[3]).toMatchObject({ kind: "review", verdict: "approved" });
  });

  it("counts approvals by person, latest verdict wins", () => {
    expect(countApprovals([
      { user: { login: "a" }, state: "APPROVED", submitted_at: "2026-01-01T00:00:00Z" },
      { user: { login: "a" }, state: "CHANGES_REQUESTED", submitted_at: "2026-01-02T00:00:00Z" },
      { user: { login: "b" }, state: "APPROVED", submitted_at: "2026-01-01T00:00:00Z" },
      { user: { login: "b" }, state: "COMMENTED", submitted_at: "2026-01-03T00:00:00Z" },
    ])).toBe(1);
  });
});

describe("github adapter", () => {
  it("lists and builds the detail from several calls", async () => {
    const { call, calls } = fake({
      "GET repos/{owner}/{repo}/pulls?state=open": [pr()],
      "GET repos/{owner}/{repo}/pulls/7/files": [{ filename: "a.ts", additions: 2, deletions: 1 }],
      "GET repos/{owner}/{repo}/pulls/7/comments": [],
      "GET repos/{owner}/{repo}/pulls/7/reviews": [{ id: 1, user: { login: "bob" }, state: "APPROVED", body: "lgtm", submitted_at: "2026-01-02T00:00:00Z" }],
      "GET repos/{owner}/{repo}/issues/7/comments": [],
      "GET repos/{owner}/{repo}/commits/abc123/check-runs": { check_runs: [{ name: "ci", status: "completed", conclusion: "success", html_url: "u" }] },
      "GET repos/{owner}/{repo}/pulls/7": pr(),
    });
    const a = githubAdapter(call);
    expect((await a.list("/d", "open")).map((p) => p.number)).toEqual([7]);
    const d = await a.detail("/d", 7);
    expect(d).toMatchObject({ number: 7, body: "text", labels: ["bug"], reviewers: ["bob"], approvals: 1, mergeable: true, files: [{ path: "a.ts", adds: 2, dels: 1 }], checks: [{ name: "ci", status: "success" }] });
    expect(d.comments.map((c) => c.kind)).toEqual(["review"]);
    expect(calls.every((c) => c.method === "GET")).toBe(true);
  });

  it("posts comments, line comments with the head commit, and reviews", async () => {
    const { call, calls } = fake({ "GET repos/{owner}/{repo}/pulls/7": pr(), "POST ": {}, "PUT ": {}, "PATCH ": {} });
    const a = githubAdapter(call);
    await a.comment("/d", 7, "hello");
    await a.inline("/d", 7, { path: "a.ts", line: 3, side: "old", body: "why" });
    await a.review("/d", 7, { verdict: "request_changes", body: "no" });
    await a.review("/d", 7, { verdict: "approve", body: "" });
    await a.merge("/d", 7, "squash");
    await a.close("/d", 7);
    const posts = calls.filter((c) => c.method !== "GET");
    expect(posts[0]).toMatchObject({ method: "POST", path: "repos/{owner}/{repo}/issues/7/comments", body: { body: "hello" } });
    expect(posts[1]).toMatchObject({ path: "repos/{owner}/{repo}/pulls/7/comments", body: { body: "why", commit_id: "abc123", path: "a.ts", line: 3, side: "LEFT" } });
    expect(posts[2]!.body).toEqual({ event: "REQUEST_CHANGES", body: "no", commit_id: "abc123" });
    expect(posts[3]!.body).toEqual({ event: "APPROVE", commit_id: "abc123" });
    expect(posts[4]).toMatchObject({ method: "PUT", path: "repos/{owner}/{repo}/pulls/7/merge", body: { merge_method: "squash" } });
    expect(posts[5]).toMatchObject({ method: "PATCH", body: { state: "closed" } });
  });

  it("asks for the raw diff media type", async () => {
    const { call, calls } = fake({ "GET repos/{owner}/{repo}/pulls/7": "diff --git a/x b/x\n" });
    expect(await githubAdapter(call).diff("/d", 7)).toContain("diff --git");
    expect(calls[0]!.accept).toBe("application/vnd.github.diff");
  });
});
