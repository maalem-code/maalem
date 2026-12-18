import { describe, expect, test } from "bun:test";
import { type ApprovalRule, decide, toolCallPaths } from "./rules.js";

const rule = (o: Partial<ApprovalRule> & Pick<ApprovalRule, "action">): ApprovalRule => ({ id: o.id ?? o.action, workspaceId: "w", tool: "read", scope: "worktree", createdAt: 1, ...o });
const wt = ["/work/app/wt"];

describe("decide", () => {
  test("no rule: ask the human", () => {
    expect(decide([], { kind: "read", paths: ["/work/app/wt/a.ts"] }, wt).action).toBe("ask");
  });
  test("allow reading inside the worktree, not outside, not without a path", () => {
    const r = [rule({ action: "allow" })];
    expect(decide(r, { kind: "read", paths: ["/work/app/wt/src/a.ts"] }, wt).action).toBe("allow");
    expect(decide(r, { kind: "read", paths: ["/etc/passwd"] }, wt).action).toBe("ask");
    expect(decide(r, { kind: "read", paths: ["/work/app/wt/a.ts", "/etc/passwd"] }, wt).action).toBe("ask");
    expect(decide(r, { kind: "read", paths: [] }, wt).action).toBe("ask");
  });
  test("path tricks do not escape the worktree", () => {
    const r = [rule({ action: "allow" })];
    expect(decide(r, { kind: "read", paths: ["/work/app/wt/../secret"] }, wt).action).toBe("ask");
    expect(decide(r, { kind: "read", paths: ["/work/app/wt-evil/a"] }, wt).action).toBe("ask");
    expect(decide(r, { kind: "read", paths: ["relative/a.ts"] }, wt).action).toBe("ask");
  });
  test("a rule only covers its tool kind; unknown kinds count as other", () => {
    const r = [rule({ action: "allow", tool: "read" })];
    expect(decide(r, { kind: "edit", paths: ["/work/app/wt/a"] }, wt).action).toBe("ask");
    expect(decide([rule({ action: "allow", tool: "other", scope: "any" })], { kind: "weird", paths: [] }, wt).action).toBe("allow");
    expect(decide([rule({ action: "allow", tool: "other", scope: "any" })], { kind: null, paths: [] }, wt).action).toBe("allow");
  });
  test("deny beats ask beats allow", () => {
    const all = [rule({ id: "a", action: "allow", tool: "*", scope: "any" }), rule({ id: "k", action: "ask", tool: "delete", scope: "any" }), rule({ id: "d", action: "deny", tool: "delete", scope: "any" })];
    expect(decide(all, { kind: "delete", paths: [] }, wt)).toMatchObject({ action: "deny", rule: { id: "d" } });
    expect(decide(all.slice(0, 2), { kind: "delete", paths: [] }, wt)).toMatchObject({ action: "ask", rule: { id: "k" } });
    expect(decide(all.slice(0, 2), { kind: "read", paths: [] }, wt)).toMatchObject({ action: "allow", rule: { id: "a" } });
  });
});

describe("toolCallPaths", () => {
  test("reads locations and rawInput path fields", () => {
    expect(toolCallPaths({ locations: [{ path: "/a" }], rawInput: { file_path: "/b", other: 1 } }).sort()).toEqual(["/a", "/b"]);
    expect(toolCallPaths(undefined)).toEqual([]);
  });
});
