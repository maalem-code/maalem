import { lineDiff, type DiffRow } from "./linediff";
import type { TranscriptItem } from "./transcript";

export type ToolItem = Extract<TranscriptItem, { kind: "tool" }>;

/** `/work/wt/src/a.ts` -> `src/a.ts` when the path is inside one of the given roots. */
export function relativize(p: string, roots: string[]): string {
  for (const r of roots) if (r && p.startsWith(r.endsWith("/") ? r : r + "/")) return p.slice(r.length + (r.endsWith("/") ? 0 : 1));
  return p;
}

export type ToolCategory = "read" | "edit" | "run" | "search" | "web" | "agent" | "other";

/** A call that started a subagent. */
export const isAgentCall = (t: ToolItem) => t.name === "Agent" || t.name === "Task";

export function categoryOf(t: ToolItem): ToolCategory {
  if (isAgentCall(t)) return "agent";
  switch (t.toolKind) {
    case "read":
      return "read";
    case "edit":
    case "delete":
    case "move":
      return "edit";
    case "execute":
      return "run";
    case "search":
      return "search";
    case "fetch":
      return "web";
    default:
      return "other";
  }
}

const VERB: Record<ToolCategory, string> = { read: "Lecture", edit: "Modification", run: "Commande", search: "Recherche", web: "Web", agent: "Agent", other: "" };

/** One short line: what the agent did, to what. */
export function toolLabel(t: ToolItem, roots: string[]): { verb: string; target: string } {
  const cat = categoryOf(t);
  const file = t.path ?? t.diffs[0]?.path;
  const input = t.input ?? {};
  let target = t.title;
  if (cat === "run") target = String(input.command ?? t.title);
  else if ((cat === "read" || cat === "edit") && (file || input.file_path)) target = String(file ?? input.file_path);
  else if (cat === "search") target = String(input.pattern ?? input.query ?? t.title);
  else if (cat === "web") target = String(input.url ?? input.query ?? t.title);
  else if (cat === "agent") target = String(input.description ?? t.title);
  target = relativize(target, roots).split("\n")[0]!;
  // "Read src/a.ts" already says it: do not repeat the verb in the target
  const verb = VERB[cat];
  return { verb, target: verb ? target : t.name && t.name !== t.title ? `${t.name} ${target}` : target };
}

/** "3 commandes, 2 lectures": the line shown on a collapsed group. */
export function groupSummary(tools: ToolItem[]): string {
  const n: Record<ToolCategory, number> = { read: 0, edit: 0, run: 0, search: 0, web: 0, agent: 0, other: 0 };
  for (const t of tools) n[categoryOf(t)]++;
  const plural = (k: number, one: string, many: string) => (k ? `${k} ${k > 1 ? many : one}` : "");
  return [
    plural(n.read, "lecture", "lectures"),
    plural(n.edit, "modification", "modifications"),
    plural(n.run, "commande", "commandes"),
    plural(n.search, "recherche", "recherches"),
    plural(n.web, "accès web", "accès web"),
    plural(n.agent, "agent", "agents"),
    plural(n.other, "autre action", "autres actions"),
  ]
    .filter(Boolean)
    .join(", ");
}

export type Block = { kind: "item"; item: TranscriptItem } | { kind: "tools"; key: string; tools: ToolItem[] };

/** Consecutive tool calls become one collapsible group; everything else passes through. */
export function groupTools(items: TranscriptItem[]): Block[] {
  const out: Block[] = [];
  for (const item of items) {
    if (item.kind === "tool") {
      const last = out[out.length - 1];
      if (last?.kind === "tools") last.tools.push(item);
      else out.push({ kind: "tools", key: item.key, tools: [item] });
    } else out.push({ kind: "item", item });
  }
  return out;
}

/** A diff reduced to the changed lines and `n` lines of context around them, with "…" between distant changes. */
export function compactDiff(oldText: string, newText: string, n = 2): (DiffRow | { type: "gap" })[] {
  const rows = lineDiff(oldText, newText);
  const keep = new Array<boolean>(rows.length).fill(false);
  rows.forEach((r, i) => {
    if (r.type !== "ctx") for (let k = Math.max(0, i - n); k <= Math.min(rows.length - 1, i + n); k++) keep[k] = true;
  });
  const out: (DiffRow | { type: "gap" })[] = [];
  rows.forEach((r, i) => {
    if (keep[i]) out.push(r);
    else if (out.length && out[out.length - 1]!.type !== "gap" && keep.slice(i).some(Boolean)) out.push({ type: "gap" });
  });
  return out;
}
