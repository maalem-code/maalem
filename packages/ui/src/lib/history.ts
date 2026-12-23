import { formatTag, t } from "@/i18n";
import type { ExternalSession, LinkKind } from "@maalem/protocol";

export interface HistoryFilter {
  query: string;
  /** Leave out sessions that ran in Maalem's own worktrees (the default: they are already in Maalem). */
  hideMaalem: boolean;
  onlyRemote: boolean;
}
export interface ProjectGroup {
  cwd: string;
  /** Last folder name. */
  name: string;
  sessions: ExternalSession[];
  costUsd: number;
  updatedAt: number;
}
export const lastSegment = (p: string) => p.replace(/\/+$/, "").split("/").pop() || p;

export function filterSessions(all: ExternalSession[], f: HistoryFilter): ExternalSession[] {
  const q = f.query.trim().toLowerCase();
  return all.filter((s) => {
    if (f.hideMaalem && s.inMaalem) return false;
    if (f.onlyRemote && !s.remote) return false;
    if (!q) return true;
    return [s.title, s.firstPrompt, s.cwd, s.branch].some((t) => t?.toLowerCase().includes(q));
  });
}
/** One group per project folder, most recently active first; sessions inside too. */
export function groupByProject(list: ExternalSession[]): ProjectGroup[] {
  const by = new Map<string, ProjectGroup>();
  for (const s of list) {
    const g = by.get(s.cwd) ?? { cwd: s.cwd, name: lastSegment(s.cwd), sessions: [], costUsd: 0, updatedAt: 0 };
    g.sessions.push(s);
    g.costUsd += s.costUsd ?? 0;
    g.updatedAt = Math.max(g.updatedAt, s.updatedAt);
    by.set(s.cwd, g);
  }
  const groups = [...by.values()];
  for (const g of groups) g.sessions.sort((a, b) => b.updatedAt - a.updatedAt);
  return groups.sort((a, b) => b.updatedAt - a.updatedAt);
}
export const totalCost = (list: ExternalSession[]) => list.reduce((n, s) => n + (s.costUsd ?? 0), 0);
export const fmtUsd = (n: number) => new Intl.NumberFormat(formatTag.value, { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: n < 1 ? 3 : 2 }).format(n);

/** The workspace repository a session's folder belongs to (the folder itself, or one inside it), to preselect on import. */
export function repoFor(cwd: string, repos: { id: string; path: string }[]): string | undefined {
  const inside = (p: string) => cwd === p || cwd.startsWith(p.endsWith("/") ? p : `${p}/`);
  return repos.filter((r) => inside(r.path)).sort((a, b) => b.path.length - a.path.length)[0]?.id;
}

/** Kept sessions offered as link targets: those Maalem does not already show, most recent first, at most `max`. */
export function linkableExternal(all: ExternalSession[], max = 50): ExternalSession[] {
  return all.filter((s) => !s.maalemSession && !s.inMaalem).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, max);
}

/** Message key of each link kind (the kind itself has a dash). */
export const LINK_KEY: Record<LinkKind, "related" | "continues" | "dependsOn"> = { related: "related", continues: "continues", "depends-on": "dependsOn" };
/** Read at render time (getters), so the labels follow the language. */
export const LINK_LABEL: Record<LinkKind, string> = {
  get related() { return t("historyLib.link.related"); },
  get continues() { return t("historyLib.link.continues"); },
  get "depends-on"() { return t("historyLib.link.dependsOn"); },
};
/** The same link read from the other end. */
export const LINK_LABEL_REVERSE: Record<LinkKind, string> = {
  get related() { return t("historyLib.linkReverse.related"); },
  get continues() { return t("historyLib.linkReverse.continues"); },
  get "depends-on"() { return t("historyLib.linkReverse.dependsOn"); },
};

/** The links panel under the session header is open (one flag: the button is in the header, the panel below it). */
import { ref } from "vue";
export const linksOpen = ref(false);
