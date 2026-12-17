import type { ReviewComment } from "@maalem/protocol";

const fence = (s: string) => (s.includes("```") ? "~~~~" : "```");

/** Turn comments (and an optional general remark) into one prompt for the agent. */
export function formatReview(comments: ReviewComment[], general = ""): string {
  const out: string[] = ["Code review of your changes. Address each comment below, then tell me what you changed.", ""];
  if (general.trim()) out.push(general.trim(), "");
  const byFile = new Map<string, ReviewComment[]>();
  for (const c of comments) byFile.set(c.path, [...(byFile.get(c.path) ?? []), c]);
  for (const [path, list] of [...byFile].sort(([a], [b]) => a.localeCompare(b))) {
    out.push(`## ${path}`, "");
    for (const c of [...list].sort((a, b) => a.line - b.line)) {
      const where = c.side === "old" ? `line ${c.line} of the previous version (deleted line)` : `line ${c.line}`;
      const f = fence(c.lineText);
      out.push(`- ${where}:`, `  ${f}`, `  ${c.lineText}`, `  ${f}`, `  → ${c.text.trim().replace(/\n/g, "\n    ")}`, "");
    }
  }
  return out.join("\n").trimEnd();
}
