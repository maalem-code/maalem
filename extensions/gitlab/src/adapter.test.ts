import { afterAll, describe, expect, it } from "bun:test";
import { countLines, defaultOptions, gitlabAdapter, toComments, toMergeable, toState, toSummary, toUnifiedDiff } from "./adapter.js";

describe("gitlab mapping", () => {
  it("maps states and summaries", () => {
    expect(["opened", "locked", "closed", "merged"].map(toState)).toEqual(["open", "open", "closed", "merged"]);
    expect(toSummary({ iid: 4, title: "t", author: { username: "ada" }, state: "opened", draft: true, source_branch: "f", target_branch: "main", updated_at: "2026-01-02T00:00:00Z", web_url: "u" })).toMatchObject({ number: 4, author: "ada", state: "open", draft: true, head: "f", base: "main" });
  });
  it("maps merge status", () => {
    expect(toMergeable("mergeable")).toBe(true);
    expect(toMergeable("checking")).toBeNull();
    expect(toMergeable("conflict")).toBe(false);
  });
  it("builds a unified diff with git-like headers, and counts lines", () => {
    const text = toUnifiedDiff([{ old_path: "a.ts", new_path: "a.ts", diff: "@@ -1 +1,2 @@\n-x\n+y\n+z\n" }, { old_path: "n.ts", new_path: "n.ts", new_file: true, diff: "@@ -0,0 +1 @@\n+hi" }]);
    expect(text).toContain("diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@");
    expect(text).toContain("new file mode 100644\n--- /dev/null\n+++ b/n.ts\n@@ -0,0 +1 @@\n+hi\n");
    expect(countLines("@@ -1 +1,2 @@\n-x\n+y\n+z\n")).toEqual({ adds: 2, dels: 1 });
  });
  it("keeps human notes, maps inline positions, drops system notes", () => {
    const out = toComments([
      { id: 1, system: true, body: "assigned" },
      { id: 2, author: { username: "b" }, body: "line", created_at: "2026-01-01T00:00:02Z", position: { new_path: "a.ts", new_line: 3 } },
      { id: 3, author: { username: "a" }, body: "hi", created_at: "2026-01-01T00:00:01Z" },
      { id: 4, author: { username: "c" }, body: "old", created_at: "2026-01-01T00:00:03Z", position: { old_path: "a.ts", old_line: 9, new_line: null } },
    ]);
    expect(out.map((c) => [c.id, c.kind, c.line, c.side])).toEqual([["n3", "comment", undefined, undefined], ["n2", "inline", 3, "new"], ["n4", "inline", 9, "old"]]);
  });
});

describe("gitlab adapter against a fake server", () => {
  const seen: { method: string; url: string; token: string | null; body: any }[] = [];
  const mrJson = { iid: 5, title: "Add x", description: "body", author: { username: "ada" }, state: "opened", source_branch: "f", target_branch: "main", updated_at: "2026-01-02T00:00:00Z", web_url: "u", labels: ["bug"], reviewers: [{ username: "bob" }], detailed_merge_status: "mergeable", head_pipeline: { status: "failed", web_url: "p" }, diff_refs: { base_sha: "b", start_sha: "s", head_sha: "h" } };
  const changes = { ...mrJson, changes: [{ old_path: "old.ts", new_path: "a.ts", renamed_file: true, diff: "@@ -1 +1 @@\n-a\n+b\n" }] };
  const server = Bun.serve({
    port: 0,
    async fetch(req) {
      const u = new URL(req.url);
      const body = req.method === "GET" ? null : await req.json().catch(() => null);
      seen.push({ method: req.method, url: u.pathname + u.search, token: req.headers.get("private-token"), body });
      const p = u.pathname.replace("/api/v4/projects/group%2Fproj/", "");
      if (req.method === "GET" && p === "merge_requests") return Response.json([mrJson]);
      if (p === "merge_requests/5/changes") return Response.json(changes);
      if (p === "merge_requests/5" && req.method === "GET") return Response.json(mrJson);
      if (p === "merge_requests/5/notes" && req.method === "GET") return Response.json([{ id: 1, author: { username: "bob" }, body: "hi", created_at: "2026-01-01T00:00:00Z" }]);
      if (p === "merge_requests/5/approvals") return Response.json({ approved_by: [{}, {}] });
      if (p === "merge_requests/9/notes") return Response.json({ message: "403 Forbidden" }, { status: 403 });
      return Response.json({});
    },
  });
  afterAll(() => server.stop(true));
  const make = (token: string | null = "sekret") => gitlabAdapter({ ...defaultOptions(() => ["git.example.org"]), token: () => token ?? undefined, remoteUrl: async () => "git@git.example.org:group/proj.git", apiBase: () => `http://127.0.0.1:${server.port}/api/v4` });

  it("lists, builds the detail, sends the token only as a header", async () => {
    const a = make();
    expect((await a.list("/d", "open"))[0]).toMatchObject({ number: 5, state: "open" });
    const d = await a.detail("/d", 5);
    expect(d).toMatchObject({ approvals: 2, mergeable: true, labels: ["bug"], reviewers: ["bob"], checks: [{ name: "pipeline", status: "failure" }], files: [{ path: "a.ts", adds: 1, dels: 1 }] });
    expect(d.comments).toHaveLength(1);
    expect(seen.every((s) => s.token === "sekret" && !s.url.includes("sekret"))).toBe(true);
    expect(await a.diff("/d", 5)).toContain("rename to a.ts");
  });

  it("posts notes, line discussions (with the diff refs), approvals, merges and closes", async () => {
    seen.length = 0;
    const a = make();
    await a.comment("/d", 5, "hello");
    await a.inline("/d", 5, { path: "a.ts", line: 7, side: "new", body: "why" });
    await a.review("/d", 5, { verdict: "approve", body: "lgtm" });
    await a.merge("/d", 5, "squash");
    await a.close("/d", 5);
    const writes = seen.filter((s) => s.method !== "GET").map((s) => [s.method, s.url.replace("/api/v4/projects/group%2Fproj/", ""), s.body]);
    expect(writes[0]).toEqual(["POST", "merge_requests/5/notes", { body: "hello" }]);
    expect(writes[1]![2]).toEqual({ body: "why", position: { position_type: "text", base_sha: "b", start_sha: "s", head_sha: "h", old_path: "old.ts", new_path: "a.ts", new_line: 7 } });
    expect(writes.slice(2).map((w) => [w[0], w[1]])).toEqual([["POST", "merge_requests/5/notes"], ["POST", "merge_requests/5/approve"], ["PUT", "merge_requests/5/merge"], ["PUT", "merge_requests/5"]]);
    expect(writes[4]![2]).toEqual({ squash: true, should_remove_source_branch: false });
    expect(writes[5]![2]).toEqual({ state_event: "close" });
  });

  it("explains missing token, unknown host, API errors; no request-changes", async () => {
    expect(await make(null).available()).toMatchObject({ ok: false });
    expect(await make().available()).toEqual({ ok: true });
    await expect(make(null).list("/d", "open")).rejects.toThrow("GITLAB_TOKEN");
    const other = gitlabAdapter({ ...defaultOptions(() => []), token: () => "t", remoteUrl: async () => "git@evil.example:group/proj.git", apiBase: () => "http://127.0.0.1:1" });
    await expect(other.list("/d", "open")).rejects.toThrow("declared GitLab host");
    await expect(make().comment("/d", 9, "x")).rejects.toThrow("403 Forbidden");
    await expect(make().review("/d", 5, { verdict: "request_changes", body: "x" })).rejects.toThrow();
  });
});
