/** What an agent asks to do, as ACP names it (`toolCall.kind`); "*" in a rule means any of them. */
export const TOOL_KINDS = ["read", "edit", "delete", "move", "search", "execute", "think", "fetch", "other"] as const;
export type ToolKind = (typeof TOOL_KINDS)[number];

export type RuleAction = "allow" | "ask" | "deny";
/** `worktree`: only when every file the call names is inside the session's worktree(s). `any`: whatever it names. */
export type RuleScope = "worktree" | "any";

/** One approval rule of a workspace. Rules are explicit, listed and attributable; nothing is learned silently. */
export interface ApprovalRule {
  id: string;
  workspaceId: string;
  tool: ToolKind | "*";
  scope: RuleScope;
  action: RuleAction;
  note?: string;
  createdBy?: string;
  createdAt: number;
}

export interface ToolCallInfo {
  kind?: string | null;
  /** Files the call names (ACP `locations`, `rawInput.file_path`…). Empty when it names none or we cannot tell. */
  paths: string[];
}

export interface RuleDecision {
  action: RuleAction;
  /** The rule that decided; absent when nothing matched (the human is asked). */
  rule?: ApprovalRule;
}

/** Absolute path as segments ("/" or "C:" root first, `.` and `..` resolved), or null for a relative path. No node:path: the UI imports this file. */
function segments(p: string): string[] | null {
  const parts = p.replace(/\\/g, "/").split("/");
  const drive = /^[A-Za-z]:$/.test(parts[0] ?? "");
  if (!(p.startsWith("/") || p.startsWith("\\") || drive)) return null;
  const out: string[] = [drive ? parts.shift()!.toUpperCase() : "/"];
  for (const seg of parts) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") {
      if (out.length > 1) out.pop();
    } else out.push(seg);
  }
  return out;
}
const inside = (file: string[], dir: string[]) => dir.length <= file.length && dir.every((seg, i) => file[i] === seg);

/** True when the call names at least one file and all of them are inside one of `dirs`. */
export function allInside(paths: string[], dirs: string[]): boolean {
  const roots = dirs.map(segments).filter((d): d is string[] => !!d);
  return paths.length > 0 && paths.every((p) => {
    const f = segments(p);
    return !!f && roots.some((d) => inside(f, d));
  });
}

const matches = (r: ApprovalRule, call: ToolCallInfo, dirs: string[]) => (r.tool === "*" || r.tool === (TOOL_KINDS.includes(call.kind as ToolKind) ? call.kind : "other")) && (r.scope === "any" || allInside(call.paths, dirs));

/**
 * What the rules say about a tool call. A deny beats an ask, an ask beats an allow, and no match means ask:
 * the human is always the default, and a rule can only take a question away from them, never invent an answer.
 */
export function decide(rules: ApprovalRule[], call: ToolCallInfo, dirs: string[]): RuleDecision {
  const hit = (a: RuleAction) => rules.find((r) => r.action === a && matches(r, call, dirs));
  const rule = hit("deny") ?? hit("ask") ?? hit("allow");
  return rule ? { action: rule.action, rule } : { action: "ask" };
}

/** Files named by an ACP tool call: `locations[].path` and the usual path fields of `rawInput`. */
export function toolCallPaths(toolCall: { locations?: { path?: string }[] | null; rawInput?: unknown } | undefined): string[] {
  const out = new Set<string>();
  for (const l of toolCall?.locations ?? []) if (typeof l?.path === "string") out.add(l.path);
  const raw = toolCall?.rawInput as Record<string, unknown> | undefined;
  if (raw && typeof raw === "object") for (const k of ["file_path", "path", "filePath", "notebook_path"]) if (typeof raw[k] === "string") out.add(raw[k] as string);
  return [...out];
}

/** French names of the tool kinds, for the interface. */
export const TOOL_LABEL_FR: Record<ToolKind | "*", string> = { "*": "tout", read: "lecture", edit: "modification", delete: "suppression", move: "déplacement", search: "recherche", execute: "commande", think: "réflexion", fetch: "réseau", other: "autre" };

export const describeRule = (r: Pick<ApprovalRule, "tool" | "scope" | "action">) =>
  `${{ allow: "Toujours autoriser", ask: "Toujours demander", deny: "Toujours refuser" }[r.action]} · ${TOOL_LABEL_FR[r.tool]}${r.scope === "worktree" ? " dans le worktree" : ""}`;
