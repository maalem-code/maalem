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

describe("foldAudit", () => {
  test("says who did what, in order, without the noise", () => {
    const e = foldAudit(story(), who);
    expect(e.map((x) => x.text)).toEqual([
      "Lionel a envoyé un message",
      "L'agent demande l'autorisation : bun test",
      "Awa a autorisé : bun test",
      "Une règle (Toujours autoriser · lecture dans le worktree) a autorisé : Read a.ts",
      "Fin du tour : 2 appel(s) d'outil (1 modification, 1 commande)",
      "Awa a commenté src/health.ts:3",
      "Lionel a lancé la vérification « tests »",
      "Vérification « tests » : en échec",
      "Lionel a fusionné malgré des vérifications non vertes",
      "Lionel a fusionné dans le dépôt source (app)",
    ]);
    expect(e[2]!.actor).toEqual({ kind: "user", id: "u2" });
    expect(e[3]!.actor.kind).toBe("rule");
  });
  test("a refusal and a cancelled approval are told apart", () => {
    seq = 0;
    const e = foldAudit([ev("permission", { id: "p", toolCall: { title: "rm x" }, options: [{ optionId: "r", kind: "reject_once" }] }), ev("permission_resolved", { id: "p", optionId: "r", by: "u1" }), ev("permission_resolved", { id: "q", optionId: null, reason: "daemon restarted" })], who);
    expect(e[1]!.text).toBe("Lionel a refusé : rm x");
    expect(e[2]!.text).toBe("Maalem a annulé : une action");
  });
  test("cancelling a queued message is attributed", () => {
    seq = 0;
    expect(foldAudit([ev("prompt_dequeued", { id: "x", reason: "cancelled", by: "u2" }), ev("prompt_dequeued", { id: "y", reason: "sent" })], who).map((x) => x.text)).toEqual(["Awa a retiré un message de la file d'attente"]);
  });
});

describe("reviewer agent", () => {
  test("a proposed comment is attributed to the agent, a request to the person", () => {
    seq = 0;
    const e = foldAudit([ev("review_requested", { by: "u1", reviewer: "r1", agent: "claude-code" }), ev("review_comment", { path: "a.ts", line: 4, text: "unchecked null", by: "agent:r1", proposed: true })], who);
    expect(e.map((x) => x.text)).toEqual(["Lionel a demandé une relecture à un agent (claude-code)", "Un agent relecteur a proposé un commentaire sur a.ts:4"]);
    expect(e[1]!.actor).toEqual({ kind: "agent" });
    expect(sessionFacts([ev("review_comment", { path: "a.ts", line: 1, text: "x", by: "agent:r1", proposed: true })]).reviewComments).toBe(0);
  });
});

describe("auditMarkdown", () => {
  test("lists entries oldest first with their detail", () => {
    const md = auditMarkdown("Session démo", [{ title: "Session démo", entries: foldAudit(story(), who) }], Date.UTC(2026, 11, 18, 12, 0));
    expect(md).toContain("# Historique : Session démo");
    expect(md).toContain("`2026-12-18 10:01` Lionel a envoyé un message\n  > Ajoute un endpoint /health");
    expect(md.indexOf("a envoyé un message")).toBeLessThan(md.indexOf("a fusionné dans le dépôt source"));
  });
  test("an empty section says so", () => {
    expect(auditMarkdown("x", [{ title: "vide", entries: [] }])).toContain("_Aucun événement._");
  });
});

describe("buildPrBody", () => {
  test("counts what the log says and flags an override", () => {
    const f = sessionFacts(story());
    expect(f).toMatchObject({ turns: 1, toolCalls: 2, reviewComments: 1, approvals: { allowed: 1, byRule: 1 } });
    const body = buildPrBody({ title: "Health", description: "Ajoute /health.", sessions: [{ title: "Backend", events: story() }] }, who);
    expect(body).toContain("Ajoute /health.");
    expect(body).toContain("« Ajoute un endpoint /health »");
    expect(body).toContain("1 autorisée(s) et 0 refusée(s) par un humain, 1 autorisée(s) et 0 refusée(s) par une règle");
    expect(body).toContain("❌ tests (app) — en échec");
    expect(body).toContain("⚠️ Fusion malgré des vérifications non vertes par Lionel : flaky, relu à la main");
  });
});
