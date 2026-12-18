import type { CheckResult } from "./checks.js";
import { foldChecks } from "./checks.js";
import { describeRule, TOOL_LABEL_FR, type ToolKind } from "./rules.js";

/** Who did it: a person, the agent, a workspace rule, or Maalem itself. */
export type AuditActor = { kind: "user"; id: string } | { kind: "agent" } | { kind: "rule"; id: string } | { kind: "system" };
export type AuditCategory = "prompt" | "approval" | "review" | "check" | "delivery" | "coordination" | "agent";

export interface AuditEntry {
  seq: number;
  ts: number;
  actor: AuditActor;
  category: AuditCategory;
  /** One line, in French (it is shown to the team and pasted into pull requests). */
  text: string;
  /** The message, comment or reason behind it. */
  detail?: string;
}

interface Ev {
  seq: number;
  ts: number;
  kind: string;
  data: unknown;
}
type Who = (userId: string) => string;
type D = Record<string, unknown>;

const str = (v: unknown, max = 400) => (typeof v === "string" ? (v.length > max ? `${v.slice(0, max)}…` : v) : undefined);
const user = (id: unknown): AuditActor => (typeof id === "string" && id.startsWith("agent:") ? { kind: "agent" } : typeof id === "string" && id ? { kind: "user", id } : { kind: "system" });
const toolTitle = (tc: unknown) => str((tc as { title?: string; kind?: string } | undefined)?.title ?? (tc as { kind?: string } | undefined)?.kind, 120) ?? "une action";
const DELIVERY: Record<string, string> = { commit: "a validé les changements (commit)", push: "a poussé la branche", pr: "a ouvert une pull request", merge: "a fusionné dans le dépôt source" };

/**
 * The story of a session as a list of who-did-what, from its event log (the log stays the source of truth: nothing is stored for this).
 * Noise (streamed text, tool output, state changes) is left out; each turn ends with a one-line count of what the agent did.
 */
export function foldAudit(events: Ev[], who: Who = (id) => id): AuditEntry[] {
  const out: AuditEntry[] = [];
  const asked = new Map<string, { title: string; options: { optionId: string; kind: string }[] }>();
  const checks = new Map<string, { name: string; mount: string }>();
  let tools: Record<string, number> = {};
  const add = (e: Ev, actor: AuditActor, category: AuditCategory, text: string, detail?: string) => out.push({ seq: e.seq, ts: e.ts, actor, category, text, ...(detail ? { detail } : {}) });
  const name = (a: AuditActor) => (a.kind === "user" ? who(a.id) : a.kind === "agent" ? "Un agent relecteur" : "Maalem");

  for (const e of events) {
    const d = (e.data ?? {}) as D;
    switch (e.kind) {
      case "user_prompt": {
        const a = user(d.by);
        add(e, a, "prompt", `${name(a)} a envoyé un message`, str(d.text));
        break;
      }
      case "prompt_queued": {
        const a = user(d.by);
        add(e, a, "prompt", `${name(a)} a mis un message en file d'attente`, str(d.text));
        break;
      }
      case "prompt_dequeued":
        if (d.reason === "cancelled") {
          const a = user(d.by);
          add(e, a, "prompt", `${name(a)} a retiré un message de la file d'attente`);
        }
        break;
      case "permission": {
        const title = toolTitle(d.toolCall);
        asked.set(String(d.id), { title, options: (d.options as { optionId: string; kind: string }[] | undefined) ?? [] });
        add(e, { kind: "agent" }, "approval", `L'agent demande l'autorisation : ${title}`);
        break;
      }
      case "permission_resolved": {
        const q = asked.get(String(d.id));
        const title = q?.title ?? "une action";
        const chosen = q?.options.find((o) => o.optionId === d.optionId);
        const a = user(d.by);
        const verb = !d.optionId ? "a annulé" : chosen?.kind.startsWith("reject") ? "a refusé" : "a autorisé";
        add(e, a, "approval", `${name(a)} ${verb} : ${title}`, str(d.reason));
        break;
      }
      case "auto_approved":
      case "auto_denied": {
        const r = d.rule as { id: string; tool: string; scope: string; action: string } | undefined;
        if (!r) break;
        add(e, { kind: "rule", id: r.id }, "approval", `Une règle (${describeRule(r as never)}) a ${e.kind === "auto_approved" ? "autorisé" : "refusé"} : ${toolTitle(d.toolCall)}`);
        break;
      }
      case "check_started": {
        const a = user(d.by);
        checks.set(String(d.runId), { name: String(d.name ?? ""), mount: String(d.mount ?? "") });
        add(e, a, "check", `${name(a)} a lancé la vérification « ${String(d.name ?? "")} »`, str(d.command, 200));
        break;
      }
      case "check_finished": {
        const c = checks.get(String(d.runId));
        const label = { passed: "réussie", failed: "en échec", timeout: "délai dépassé", error: "erreur" }[String(d.status) as "passed"] ?? String(d.status);
        add(e, { kind: "system" }, "check", `Vérification « ${c?.name ?? "?"} » : ${label}`, d.status === "passed" ? undefined : str(d.output, 600));
        break;
      }
      case "check_override": {
        const a = user(d.by);
        add(e, a, "check", `${name(a)} a fusionné malgré des vérifications non vertes`, [str(d.reason), str(d.detail)].filter(Boolean).join(" — "));
        break;
      }
      case "review_comment": {
        const a = user(d.by);
        add(e, a, "review", `${name(a)} a ${d.proposed ? "proposé un commentaire sur" : "commenté"} ${String(d.path)}${d.line ? `:${String(d.line)}` : ""}`, str(d.text));
        break;
      }
      case "review_requested": {
        const a = user(d.by);
        add(e, a, "review", `${name(a)} a demandé une relecture à un agent${d.agent ? ` (${String(d.agent)})` : ""}`);
        break;
      }
      case "review_comment_deleted": {
        const a = user(d.by);
        add(e, a, "review", `${name(a)} a supprimé un commentaire de revue${d.path ? ` sur ${String(d.path)}` : ""}`);
        break;
      }
      case "delivery": {
        const a = user(d.by);
        add(e, a, "delivery", `${name(a)} ${DELIVERY[String(d.action)] ?? `a fait « ${String(d.action)} »`}${d.mount ? ` (${String(d.mount)})` : ""}`, str(d.message ?? d.title));
        break;
      }
      case "budget_warning":
      case "budget_reached": {
        const pct = Number(d.limit) > 0 ? Math.round((Number(d.used) / Number(d.limit)) * 100) : 0;
        add(e, { kind: "system" }, "agent", e.kind === "budget_warning" ? `Budget ${d.scope === "week" ? "de la semaine" : "de la session"} à ${pct} %` : `Budget ${d.scope === "week" ? "de la semaine" : "de la session"} atteint${d.mode === "stop" ? " : la session n'accepte plus de consigne" : " (mode prévenir : rien n'est bloqué)"}`);
        break;
      }
      case "race_kept": {
        const a = user(d.by);
        const gone = ((d.discarded as { agent?: string; title?: string }[] | undefined) ?? []).map((x) => x.agent ?? "?").join(", ");
        add(e, a, "delivery", `${name(a)} a gardé cette session de la course${gone ? ` et écarté : ${gone}` : ""}`);
        break;
      }
      case "handoff_decided": {
        const a = user(d.by);
        add(e, a, "coordination", `${name(a)} a ${d.decision === "approve" ? "approuvé" : "refusé"} une proposition de ${d.kind === "contract" ? "contrat" : "message"}`, [str(d.summary), str(d.reason)].filter(Boolean).join(" — "));
        break;
      }
      case "update": {
        const u = d as { sessionUpdate?: string; kind?: string };
        if (u.sessionUpdate === "tool_call") tools[u.kind ?? "other"] = (tools[u.kind ?? "other"] ?? 0) + 1;
        break;
      }
      case "turn_end": {
        const total = Object.values(tools).reduce((n, x) => n + x, 0);
        const parts = Object.entries(tools).map(([k, n]) => `${n} ${TOOL_LABEL_FR[(k in TOOL_LABEL_FR ? k : "other") as ToolKind]}`);
        add(e, { kind: "agent" }, "agent", `Fin du tour${total ? ` : ${total} appel(s) d'outil (${parts.join(", ")})` : ""}`);
        tools = {};
        break;
      }
      case "error":
        add(e, { kind: "system" }, "agent", "Erreur", str(d.message, 300));
        break;
      case "interrupted":
        add(e, { kind: "system" }, "agent", "Tour interrompu", str(d.reason));
        break;
    }
  }
  return out;
}

const stamp = (ts: number) => new Date(ts).toISOString().slice(0, 16).replace("T", " ");

/** Markdown of a timeline, oldest first, for export. Times are UTC. */
export function auditMarkdown(title: string, sections: { title: string; entries: AuditEntry[] }[], generatedAt = Date.now()): string {
  const lines = [`# Historique : ${title}`, "", `_Généré par Maalem le ${stamp(generatedAt)} UTC à partir du journal des sessions._`, ""];
  for (const s of sections) {
    lines.push(`## ${s.title}`, "");
    if (!s.entries.length) lines.push("_Aucun événement._", "");
    for (const e of s.entries) {
      lines.push(`- \`${stamp(e.ts)}\` ${e.text}`);
      if (e.detail) lines.push(`  > ${e.detail.replace(/\s*\n\s*/g, " ")}`);
    }
    lines.push("");
  }
  return `${lines.join("\n").trimEnd()}\n`;
}

/** What a session's log says in numbers, for pull request descriptions. */
export interface SessionSummaryFacts {
  prompts: { by?: string; text: string }[];
  approvals: { allowed: number; refused: number; byRule: number; refusedByRule: number };
  reviewComments: number;
  turns: number;
  toolCalls: number;
  checks: CheckResult[];
  overrides: { by?: string; reason: string }[];
  deliveries: { action: string; by?: string }[];
}

export function sessionFacts(events: Ev[]): SessionSummaryFacts {
  const f: SessionSummaryFacts = { prompts: [], approvals: { allowed: 0, refused: 0, byRule: 0, refusedByRule: 0 }, reviewComments: 0, turns: 0, toolCalls: 0, checks: foldChecks(events), overrides: [], deliveries: [] };
  const options = new Map<string, { optionId: string; kind: string }[]>();
  for (const e of events) {
    const d = (e.data ?? {}) as D;
    if (e.kind === "user_prompt") f.prompts.push({ text: String(d.text ?? ""), ...(typeof d.by === "string" ? { by: d.by } : {}) });
    else if (e.kind === "permission") options.set(String(d.id), (d.options as { optionId: string; kind: string }[]) ?? []);
    else if (e.kind === "permission_resolved" && d.optionId) {
      const chosen = options.get(String(d.id))?.find((o) => o.optionId === d.optionId);
      if (chosen?.kind.startsWith("reject")) f.approvals.refused++;
      else f.approvals.allowed++;
    } else if (e.kind === "auto_approved" && d.rule) f.approvals.byRule++;
    else if (e.kind === "auto_denied" && d.rule) f.approvals.refusedByRule++;
    else if (e.kind === "review_comment" && !d.proposed) f.reviewComments++;
    else if (e.kind === "turn_end") f.turns++;
    else if (e.kind === "update" && (d as { sessionUpdate?: string }).sessionUpdate === "tool_call") f.toolCalls++;
    else if (e.kind === "check_override") f.overrides.push({ reason: String(d.reason ?? ""), ...(typeof d.by === "string" ? { by: d.by } : {}) });
    else if (e.kind === "delivery") f.deliveries.push({ action: String(d.action), ...(typeof d.by === "string" ? { by: d.by } : {}) });
  }
  return f;
}

/**
 * A pull request description written from what the logs say happened: who asked for what, which approvals a human gave,
 * what the checks said, and whether anyone went around them. Nothing is invented: every line is a count or a quote of the log.
 */
export function buildPrBody(o: { title: string; description?: string; sessions: { title: string; events: Ev[] }[] }, who: Who = (id) => id): string {
  const lines: string[] = [];
  if (o.description?.trim()) lines.push(o.description.trim(), "");
  lines.push("## Ce qui s'est passé", "");
  for (const s of o.sessions) {
    const f = sessionFacts(s.events);
    const askers = [...new Set(f.prompts.map((p) => (p.by ? who(p.by) : "quelqu'un")))];
    lines.push(`### ${s.title || "Session"}`, "");
    if (f.prompts[0]) lines.push(`- Demande initiale${askers.length ? ` (${askers.join(", ")})` : ""} : « ${f.prompts[0].text.replace(/\s+/g, " ").slice(0, 200)}${f.prompts[0].text.length > 200 ? "…" : ""} »`);
    lines.push(`- ${f.prompts.length} message(s) humain(s), ${f.turns} tour(s) de l'agent, ${f.toolCalls} appel(s) d'outil`);
    const a = f.approvals;
    lines.push(`- Approbations : ${a.allowed} autorisée(s) et ${a.refused} refusée(s) par un humain, ${a.byRule} autorisée(s) et ${a.refusedByRule} refusée(s) par une règle`);
    if (f.reviewComments) lines.push(`- Revue : ${f.reviewComments} commentaire(s) sur le diff`);
    if (f.checks.length) {
      lines.push("- Vérifications :");
      for (const c of f.checks) lines.push(`  - ${c.status === "passed" ? "✅" : c.status === "running" ? "⏳" : "❌"} ${c.name}${c.mount ? ` (${c.mount})` : ""} — ${{ passed: "réussie", failed: "en échec", timeout: "délai dépassé", error: "erreur", running: "en cours" }[c.status]}${c.stale ? ", périmée (un tour a eu lieu depuis)" : ""}`);
    }
    for (const ov of f.overrides) lines.push(`- ⚠️ Fusion malgré des vérifications non vertes${ov.by ? ` par ${who(ov.by)}` : ""} : ${ov.reason}`);
    lines.push("");
  }
  lines.push("<sub>Description générée par Maalem à partir du journal des sessions.</sub>");
  return `${lines.join("\n")}\n`;
}
