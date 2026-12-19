import { describe, expect, it } from "bun:test";
import type { ExtRequest } from "@maalem/ext-api";
import { createForgeExtension } from "./daemon.js";
import type { ForgeAdapter } from "./model.js";

function setup(over: Partial<ForgeAdapter> = {}) {
  const calls: unknown[][] = [];
  const rec = (name: string) => async (...a: unknown[]) => void calls.push([name, ...a.slice(1)]);
  const adapter: ForgeAdapter = {
    capabilities: { requestChanges: false, mergeMethods: ["merge", "squash"] },
    available: async () => ({ ok: true }),
    list: async () => [],
    detail: async () => ({ head: "maalem/s1" }) as never,
    diff: async () => "diff --git a/x b/x\n",
    comment: rec("comment"), inline: rec("inline"), review: rec("review"), merge: rec("merge"), close: rec("close"),
    ...over,
  };
  const ext = createForgeExtension({ id: "fake", name: "Fake", version: "1", description: "", adapter });
  const h = ext.activate({ dataDir: "", config: {}, log() {}, sessionDirs: () => [], repos: () => [{ id: "r1", name: "r", path: "/repo" }] }) as { handlers: Record<string, (d: unknown, r: ExtRequest) => Promise<void>> };
  const replies: [string, any][] = [];
  const delivery: string[] = [];
  let gate: string | undefined;
  const as = (role: "admin" | "member"): ExtRequest => ({
    user: { id: "u", name: "Ada", role } as never,
    reply: (t, d) => void replies.push([t, d]),
    repos: () => [{ id: "r1", name: "r", path: "/repo" }],
    sessionDirs: () => [],
    delivery: (repo, branch) => ({
      check() { if (gate) throw new Error(gate); },
      record(action, detail) { delivery.push(`${repo}:${branch}:${action}:${detail ?? ""}`); },
    }),
  });
  return { h: h.handlers, calls, replies, as, delivery, blockWith: (why: string) => { gate = why; } };
}

describe("forge handlers", () => {
  it("signs comments with the member's name", async () => {
    const { h, calls, as } = setup();
    await h.comment!({ repo: "r1", number: 3, body: "nice" }, as("member"));
    expect(String(calls[0]![2])).toContain("nice");
    expect(String(calls[0]![2])).toContain("Ada");
  });

  it("only admins merge or close", async () => {
    const { h, calls, as } = setup();
    await expect(h.merge!({ repo: "r1", number: 3, method: "merge" }, as("member"))).rejects.toThrow("admin");
    await expect(h.close!({ repo: "r1", number: 3 }, as("member"))).rejects.toThrow("admin");
    expect(calls).toHaveLength(0);
    await h.merge!({ repo: "r1", number: 3, method: "squash" }, as("admin"));
    expect(calls[0]![0]).toBe("merge");
  });

  it("merging goes through the checks gate and is recorded; a blocked merge never reaches the forge", async () => {
    const { h, calls, as, delivery, blockWith } = setup();
    await h.merge!({ repo: "r1", number: 3, method: "merge" }, as("admin"));
    await h.close!({ repo: "r1", number: 4 }, as("admin"));
    expect(delivery).toEqual(["r1:maalem/s1:merge:#3 (merge)", "r1:maalem/s1:close:#4"]);
    blockWith("checks are not green : tests");
    await expect(h.merge!({ repo: "r1", number: 5, method: "merge" }, as("admin"))).rejects.toThrow("not green");
    expect(calls.filter((c) => c[0] === "merge")).toHaveLength(1);
  });

  it("refuses unsupported verdicts and merge methods, empty comments, unknown repos and bad input", async () => {
    const { h, as } = setup();
    await expect(h.review!({ repo: "r1", number: 3, verdict: "request_changes", body: "x" }, as("member"))).rejects.toThrow("request changes");
    await expect(h.review!({ repo: "r1", number: 3, verdict: "comment", body: "" }, as("member"))).rejects.toThrow("comment is required");
    await expect(h.merge!({ repo: "r1", number: 3, method: "rebase" }, as("admin"))).rejects.toThrow("not available");
    await expect(h.comment!({ repo: "nope", number: 3, body: "x" }, as("member"))).rejects.toThrow("unknown repository");
    await expect(h.comment!({ repo: "r1", number: -1, body: "x" }, as("member"))).rejects.toThrow();
    await expect(h.comment!({ repo: "r1", number: 1, body: "  " }, as("member"))).rejects.toThrow();
  });

  it("approve needs no text; the list tells the UI what the forge supports", async () => {
    const { h, calls, replies, as } = setup();
    await h.review!({ repo: "r1", number: 3, verdict: "approve" }, as("member"));
    expect(calls[0]).toEqual(["review", 3, { verdict: "approve", body: "" }]);
    await h.list!({ repo: "r1" }, as("admin"));
    expect(replies.at(-1)![0]).toBe("list");
    expect(replies.at(-1)![1]).toMatchObject({ capabilities: { requestChanges: false }, canAdmin: true });
  });

  it("reports an unavailable forge instead of failing", async () => {
    const { h, replies, as } = setup({ available: async () => ({ ok: false, reason: "not signed in" }) });
    await h.list!({ repo: "r1" }, as("member"));
    expect(replies[0]).toEqual(["unavailable", { repo: "r1", reason: "not signed in" }]);
  });
});
