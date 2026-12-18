import { buildPrBody, type ApprovalRule, type GateOutcome, type PrText, type ToolKind } from "@maalem/protocol";
import { t } from "@/i18n";

/** The words for what the protocol package describes in data: approval rules, the merge gate, the pull request description. */
export const toolLabel = (kind: ToolKind | "*") => t(`protocolText.tool.${kind}`);

export const describeRule = (r: Pick<ApprovalRule, "tool" | "scope" | "action">) =>
  t("protocolText.rule", { action: t(`protocolText.action.${r.action}`), tool: toolLabel(r.tool), where: r.scope === "worktree" ? t("protocolText.inWorktree") : "" });

export function describeGate(g: GateOutcome): string {
  const part = (key: "failing" | "running" | "stale" | "missing") => (g[key].length ? [t(`protocolText.gate.${key}`, { names: g[key].join(", ") })] : []);
  return [...part("failing"), ...part("running"), ...part("stale"), ...part("missing")].join(" · ");
}

const prText: PrText = (key, params) => t(`protocolText.pr.${key}`, params ?? {});
export const prBody = (o: Parameters<typeof buildPrBody>[0], who: (id: string) => string) => buildPrBody(o, who, prText);
