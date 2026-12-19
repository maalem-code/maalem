import { describe, expect, test } from "bun:test";
import { auditMarkdown, buildPrBody, foldAudit, sessionFacts } from "./audit.js";

let seq = 0;
const ev = (kind: string, data: unknown) => ({ seq: ++seq, ts: Date.UTC(2026, 11, 18, 10, seq), kind, data });
const who = (id: string) => ({ u1: "Lionel", u2: "Awa" })[id as "u1"] ?? id;
const story = () => {
  seq = 0;
  return [
    ev("user_prompt", { text: "Ajoute un endpoint /health", by: "u1" }),
    ev("update", { sessionUpdate: "tool_call", kind: "edit", toolCallId: "t1" }),
    ev("update", { sessionUpdate: "tool_call", kind: "execute", toolCallId: "t2" }),
    ev("permission", { id: "p1", toolCall: { title: "bun test", kind: "execute" }, options: [{ optionId: "a", kind: "allow_once" }, { optionId: "r", kind: "reject_once" }] }),
    ev("permission_resolved", { id: "p1", optionId: "a", by: "u2" }),
    ev("auto_approved", { toolCall: { title: "Read a.ts" }, optionId: "a", rule: { id: "r1", tool: "read", scope: "worktree", action: "allow" } }),
    ev("turn_end", {}),
    ev("review_comment", { path: "src/health.ts", line: 3, text: "Renvoie aussi la version", by: "u2" }),
    ev("check_started", { runId: "c1", checkId: "k", name: "tests", command: "bun test", mount: "app", by: "u1" }),
    ev("check_finished", { runId: "c1", status: "failed", output: "1 fail" }),
    ev("check_override", { mount: "app", reason: "flaky, relu à la main", by: "u1", detail: "en échec : tests" }),
    ev("delivery", { action: "merge", mount: "app", by: "u1", message: "Merge health" }),
  ];
};

const brief = (e: { code: string; params: Record<string, unknown> }) => [e.code, e.params] as const;
const labels = { heading: (t: string) => `Historique : ${t}`, generated: (w: string) => `Généré le ${w}`, none: "Aucun événement." };
const fr = (e: { code: string; params: Record<string, unknown> }) => `${e.code} ${JSON.stringify(e.params)}`;

describe("foldAudit", () => {
  test("says who did what, in order, without the noise", () => {
    const e = foldAudit(story(), who);
    expect(e.map(brief)).toEqual([
      ["prompt.sent", { name: "Lionel" }],
      ["approval.asked", { title: "bun test" }],
      ["approval.allowed", { name: "Awa", title: "bun test" }],
      ["approval.ruleAllowed", { tool: "read", scope: "worktree", action: "allow", title: "Read a.ts" }],
      ["turn.endTools", { count: 2, tools: { edit: 1, execute: 1 } }],
      ["review.commented", { name: "Awa", where: "src/health.ts:3" }],
      ["check.started", { name: "Lionel", check: "tests" }],
      ["check.finished", { check: "tests", status: "failed" }],
      ["check.override", { name: "Lionel" }],
      ["delivery.merge", { name: "Lionel", action: "merge", mount: "app" }],
    ]);
    expect(e[2]!.actor).toEqual({ kind: "user", id: "u2" });
    expect(e[3]!.actor.kind).toBe("rule");
    expect(e[0]!.detail).toBe("Ajoute un endpoint /health");
  });
  test("a refusal and a cancelled approval are told apart", () => {
    seq = 0;
    const e = foldAudit([ev("permission", { id: "p", toolCall: { title: "rm x" }, options: [{ optionId: "r", kind: "reject_once" }] }), ev("permission_resolved", { id: "p", optionId: "r", by: "u1" }), ev("permission_resolved", { id: "q", optionId: null, reason: "daemon restarted" })], who);
    expect(brief(e[1]!)).toEqual(["approval.refused", { name: "Lionel", title: "rm x" }]);
    expect(brief(e[2]!)).toEqual(["approval.cancelled", { title: "" }]);
    expect(e[2]!.actor).toEqual({ kind: "system" });
  });
  test("cancelling a queued message is attributed", () => {
    seq = 0;
    expect(foldAudit([ev("prompt_dequeued", { id: "x", reason: "cancelled", by: "u2" }), ev("prompt_dequeued", { id: "y", reason: "sent" })], who).map(brief)).toEqual([["prompt.dequeued", { name: "Awa" }]]);
  });
  test("budget, race and handoff entries carry their values", () => {
    seq = 0;
    const e = foldAudit([ev("budget_warning", { scope: "week", used: 8, limit: 10 }), ev("budget_reached", { scope: "session", mode: "stop" }), ev("race_kept", { by: "u1", discarded: [{ agent: "codex" }, {}] }), ev("handoff_decided", { by: "u2", decision: "approve", kind: "contract" })], who);
    expect(e.map(brief)).toEqual([
      ["budget.warning", { scope: "week", pct: 80 }],
      ["budget.reachedStop", { scope: "session" }],
      ["race.keptDiscarded", { name: "Lionel", discarded: "codex, ?" }],
      ["handoff.approved", { name: "Awa", kind: "contract" }],
    ]);
  });
});

describe("reviewer agent", () => {
  test("a proposed comment is attributed to the agent, a request to the person", () => {
    seq = 0;
    const e = foldAudit([ev("review_requested", { by: "u1", reviewer: "r1", agent: "claude-code" }), ev("review_comment", { path: "a.ts", line: 4, text: "unchecked null", by: "agent:r1", proposed: true })], who);
    expect(e.map(brief)).toEqual([["review.requestedAgent", { name: "Lionel", agent: "claude-code" }], ["review.proposed", { where: "a.ts:4" }]]);
    expect(e[1]!.actor).toEqual({ kind: "agent" });
    expect(sessionFacts([ev("review_comment", { path: "a.ts", line: 1, text: "x", by: "agent:r1", proposed: true })]).reviewComments).toBe(0);
  });
});

describe("auditMarkdown", () => {
  test("lists entries oldest first with their detail", () => {
    const md = auditMarkdown("Session démo", [{ title: "Session démo", entries: foldAudit(story(), who) }], { text: fr, labels, generatedAt: Date.UTC(2026, 11, 18, 12, 0) });
    expect(md).toContain("# Historique : Session démo");
    expect(md).toContain('`2026-12-18 10:01` prompt.sent {"name":"Lionel"}\n  > Ajoute un endpoint /health');
    expect(md.indexOf("prompt.sent")).toBeLessThan(md.indexOf("delivery.merge"));
  });
  test("an empty section says so, in the given words", () => {
    expect(auditMarkdown("x", [{ title: "vide", entries: [] }], { text: fr, labels })).toContain("_Aucun événement._");
    expect(auditMarkdown("x", [{ title: "empty", entries: [] }], { text: fr, labels: { heading: (t) => `History: ${t}`, generated: (w) => `at ${w}`, none: "No events." } })).toContain("_No events._");
  });
});

describe("buildPrBody", () => {
  test("counts what the log says and flags an override", () => {
    const f = sessionFacts(story());
    expect(f).toMatchObject({ turns: 1, toolCalls: 2, reviewComments: 1, approvals: { allowed: 1, byRule: 1 } });
    const body = buildPrBody({ title: "Health", description: "Ajoute /health.", sessions: [{ title: "Backend", events: story() }] }, who, (k, p) => `${k}${p ? JSON.stringify(p) : ""}`);
    expect(body).toContain("Ajoute /health.");
    expect(body).toContain('"quote":"Ajoute un endpoint /health"');
    expect(body).toContain('"allowed":1,"refused":0,"byRule":1,"refusedByRule":0');
    expect(body).toContain("❌ tests (app) — status.failed");
    expect(body).toContain('"reason":"flaky, relu à la main"');
    expect(body).toContain('overrideBy{\\"by\\":\\"Lionel\\"}');
  });
});

describe("foldAudit: decisions and failures", () => {
  test("records accepted, dismissed, resolved comments, failed deliveries and deleted tasks", () => {
    seq = 0;
    const out = foldAudit([
      ev("review_comment_status", { path: "a.ts", line: 2, from: "proposed", status: "open", by: "u1", proposed: true }),
      ev("review_comment_status", { path: "a.ts", line: 3, from: "proposed", status: "resolved", by: "u1", proposed: true }),
      ev("review_comment_status", { path: "a.ts", line: 4, from: "open", status: "resolved", by: "u2" }),
      ev("delivery", { action: "push", mount: "app", by: "u1", failed: true, message: "rejected" }),
      ev("task_deleted", { by: "u2", title: "Health" }),
    ], who).map((e) => e.code);
    expect(out).toEqual(["review.accepted", "review.dismissed", "review.resolved", "delivery.failed", "task.deleted"]);
  });
});
