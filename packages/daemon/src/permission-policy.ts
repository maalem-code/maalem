import type * as acp from "@agentclientprotocol/sdk/unstable";
import { decide, toolCallPaths, type ApprovalRule } from "@maalem/protocol";

export interface RuleNote {
  id: string;
  tool: string;
  scope: string;
  action: string;
}

/** What to do with an agent's permission request. `ask` = the human decides (the note says which rule asked for it, if one did). */
export type PermissionDecision =
  | { kind: "ask"; rule?: RuleNote }
  | { kind: "answer"; event: "auto_approved" | "auto_denied"; optionId: string; rule?: RuleNote };

/**
 * The only place that turns "own coordination tool" and workspace rules into an answer. Rules can take a question away from the
 * human, never invent an answer: no match, or no fitting option, means ask.
 */
export function decidePermission(params: acp.RequestPermissionRequest, o: { isOwnTool: boolean; rules: ApprovalRule[]; roots: string[] }): PermissionDecision {
  if (o.isOwnTool) {
    // Calling our own proposal tools is harmless: nothing happens until a human approves the handoff itself.
    const allow = params.options.find((x) => x.kind === "allow_once") ?? params.options.find((x) => x.kind === "allow_always");
    if (allow) return { kind: "answer", event: "auto_approved", optionId: allow.optionId };
  }
  if (!o.rules.length) return { kind: "ask" };
  const tc = params.toolCall as { kind?: string | null; locations?: { path?: string }[] | null; rawInput?: unknown };
  const d = decide(o.rules, { kind: tc.kind, paths: toolCallPaths(tc) }, o.roots);
  if (!d.rule) return { kind: "ask" };
  const rule: RuleNote = { id: d.rule.id, tool: d.rule.tool, scope: d.rule.scope, action: d.rule.action };
  const option = d.action === "allow" ? params.options.find((x) => x.kind === "allow_once") : d.action === "deny" ? params.options.find((x) => x.kind === "reject_once") : undefined;
  if (!option) return { kind: "ask", rule };
  return { kind: "answer", event: d.action === "allow" ? "auto_approved" : "auto_denied", optionId: option.optionId, rule };
}
