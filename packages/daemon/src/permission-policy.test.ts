import { describe, expect, test } from "bun:test";
import type { RequestPermissionRequest } from "@agentclientprotocol/sdk/unstable";
import type { ApprovalRule } from "@maalem/protocol";
import { decidePermission } from "./permission-policy.js";

const req = (kind: string, p = "/w/a.ts", options: RequestPermissionRequest["options"] = [{ optionId: "y", name: "Yes", kind: "allow_once" }, { optionId: "n", name: "No", kind: "reject_once" }]) =>
  ({ sessionId: "s", toolCall: { toolCallId: "t", kind, locations: [{ path: p }] }, options }) as unknown as RequestPermissionRequest;
const rule = (o: Partial<ApprovalRule>): ApprovalRule => ({ id: "r", workspaceId: "w", tool: "edit", scope: "worktree", action: "allow", createdAt: 1, ...o });
const roots = ["/w"];

describe("decidePermission", () => {
  test("no rule and no own tool: the human decides", () => {
    expect(decidePermission(req("edit"), { isOwnTool: false, rules: [], roots })).toEqual({ kind: "ask" });
  });
  test("our own coordination tools are allowed without asking", () => {
    expect(decidePermission(req("other"), { isOwnTool: true, rules: [], roots })).toEqual({ kind: "answer", event: "auto_approved", optionId: "y" });
  });
  test("an own tool with no allow option still goes to the human", () => {
    expect(decidePermission(req("other", "/w/a", [{ optionId: "n", name: "No", kind: "reject_once" }]), { isOwnTool: true, rules: [], roots })).toEqual({ kind: "ask" });
  });
  test("an allow rule inside the worktree answers and names the rule", () => {
    const d = decidePermission(req("edit"), { isOwnTool: false, rules: [rule({})], roots });
    expect(d).toMatchObject({ kind: "answer", event: "auto_approved", optionId: "y", rule: { id: "r", action: "allow" } });
  });
  test("a path outside the worktree is not covered by a worktree rule", () => {
    expect(decidePermission(req("edit", "/etc/passwd"), { isOwnTool: false, rules: [rule({})], roots }).kind).toBe("ask");
  });
  test("a deny rule answers with the reject option", () => {
    expect(decidePermission(req("edit"), { isOwnTool: false, rules: [rule({ action: "deny" })], roots })).toMatchObject({ kind: "answer", event: "auto_denied", optionId: "n" });
  });
  test("an ask rule keeps the question and says which rule asked", () => {
    expect(decidePermission(req("edit"), { isOwnTool: false, rules: [rule({ action: "ask" })], roots })).toMatchObject({ kind: "ask", rule: { id: "r", action: "ask" } });
  });
  test("a rule whose option the agent did not offer cannot invent an answer", () => {
    const only = [{ optionId: "n", name: "No", kind: "reject_once" as const }];
    expect(decidePermission(req("edit", "/w/a.ts", only), { isOwnTool: false, rules: [rule({})], roots })).toMatchObject({ kind: "ask", rule: { id: "r" } });
  });
});
