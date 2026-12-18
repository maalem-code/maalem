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

const MAX_DIFF_CHARS = 120_000;

/** The instructions of a reviewer session: the diff it must read (cut when huge) and how to report. */
export function formatReviewerPrompt(parts: { mount: string; diff: string }[], title: string): string {
  const multi = parts.length > 1;
  let budget = MAX_DIFF_CHARS;
  let cut = false;
  const blocks: string[] = [];
  for (const p of parts) {
    if (!p.diff.trim()) continue;
    const text = p.diff.length > budget ? ((cut = true), p.diff.slice(0, Math.max(0, budget))) : p.diff;
    budget -= text.length;
    const f = fence(text);
    blocks.push(`${multi ? `### Repository \`${p.mount}\` (prefix its file paths with \`${p.mount}/\` in your comments)\n\n` : ""}${f}diff\n${text}\n${f}`);
  }
  return [
    `You are the reviewer of another agent's work${title ? `: "${title}"` : ""}. You did NOT write this code. Review the diff below with fresh eyes.`,
    "",
    "Rules:",
    "- Do not modify any file and do not run commands that change anything. Reading the repository (it is the base the diff applies to) is fine.",
    "- Report each real problem with the `review_comment` tool, one call per issue, on the exact line (path and line number as in the diff, `line_text` copied from it).",
    "- Look for: bugs and unhandled cases, security problems, missing or weak tests, breaking an existing contract or convention, unclear or misleading code. Skip style nitpicks and praise.",
    "- Maximum 15 comments, most important first. If you find nothing worth a comment, say so in one sentence and finish.",
    "- A human triages your comments; the author agent sees only the ones they accept.",
    ...(cut ? ["", "NOTE: the diff was too large and has been cut; say in your final answer that the review is partial."] : []),
    "",
    "## Diff",
    "",
    blocks.length ? blocks.join("\n\n") : "(the diff is empty: there is nothing to review)",
  ].join("\n");
}
