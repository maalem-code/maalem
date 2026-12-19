import type { CheckResult } from "./checks.js";
import { foldChecks } from "./checks.js";
import { TOOL_KINDS } from "./rules.js";

/** Who did it: a person, the agent, a workspace rule, or Maalem itself. */
export type AuditActor = { kind: "user"; id: string } | { kind: "agent" } | { kind: "rule"; id: string } | { kind: "system" };
export type AuditCategory = "prompt" | "approval" | "review" | "check" | "delivery" | "coordination" | "agent";

/** Values a sentence is built from: names, counts, titles, paths. Flat, so the UI can hand them to its message formatter. */
export type AuditParams = Record<string, string | number | Record<string, number> | undefined>;

export interface AuditEntry {
  seq: number;
  ts: number;
  actor: AuditActor;
  category: AuditCategory;
  /** Stable name of the kind of action (`approval.allowed`, `delivery.merge`…); the UI turns it into a sentence with the `audit.<code>` message. */
  code: string;
  /** What the sentence says: `name` (the user's display name, when the actor is a user) plus the code's own values. */
  params: AuditParams;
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
const toolTitle = (tc: unknown) => str((tc as { title?: string; kind?: string } | undefined)?.title ?? (tc as { kind?: string } | undefined)?.kind, 120);
const DELIVERY = ["commit", "push", "pr", "merge"];

/**
 * The story of a session as a list of who-did-what, from its event log (the log stays the source of truth: nothing is stored for this).
 * Noise (streamed text, tool output, state changes) is left out; each turn ends with a one-line count of what the agent did.
 */
export function foldAudit(events: Ev[], who: Who = (id) => id): AuditEntry[] {
  const out: AuditEntry[] = [];
  const asked = new Map<string, { title: string; options: { optionId: string; kind: string }[] }>();
  const checks = new Map<string, { name: string; mount: string }>();
  let tools: Record<string, number> = {};
  const add = (e: Ev, actor: AuditActor, category: AuditCategory, code: string, params: AuditParams = {}, detail?: string) =>
    out.push({ seq: e.seq, ts: e.ts, actor, category, code, params: { ...(actor.kind === "user" ? { name: who(actor.id) } : {}), ...params }, ...(detail ? { detail } : {}) });

  for (const e of events) {
    const d = (e.data ?? {}) as D;
    switch (e.kind) {
      case "user_prompt":
        add(e, user(d.by), "prompt", "prompt.sent", {}, str(d.text));
        break;
      case "prompt_queued":
        add(e, user(d.by), "prompt", "prompt.queued", {}, str(d.text));
        break;
      case "prompt_dequeued":
        if (d.reason === "cancelled") add(e, user(d.by), "prompt", "prompt.dequeued");
        break;
      case "permission": {
        const title = toolTitle(d.toolCall);
        asked.set(String(d.id), { title: title ?? "", options: (d.options as { optionId: string; kind: string }[] | undefined) ?? [] });
        add(e, { kind: "agent" }, "approval", "approval.asked", { title: title ?? "" });
        break;
      }
      case "permission_resolved": {
        const q = asked.get(String(d.id));
        const chosen = q?.options.find((o) => o.optionId === d.optionId);
        const code = !d.optionId ? "approval.cancelled" : chosen?.kind.startsWith("reject") ? "approval.refused" : "approval.allowed";
        add(e, user(d.by), "approval", code, { title: q?.title ?? "" }, str(d.reason));
        break;
      }
      case "auto_approved":
      case "auto_denied": {
        const r = d.rule as { id: string; tool: string; scope: string; action: string } | undefined;
        if (!r) break;
        add(e, { kind: "rule", id: r.id }, "approval", e.kind === "auto_approved" ? "approval.ruleAllowed" : "approval.ruleRefused", { tool: r.tool, scope: r.scope, action: r.action, title: toolTitle(d.toolCall) ?? "" });
        break;
      }
      case "check_started":
        checks.set(String(d.runId), { name: String(d.name ?? ""), mount: String(d.mount ?? "") });
        add(e, user(d.by), "check", "check.started", { check: String(d.name ?? "") }, str(d.command, 200));
        break;
      case "check_finished": {
        const c = checks.get(String(d.runId));
        add(e, { kind: "system" }, "check", "check.finished", { check: c?.name ?? "?", status: String(d.status) }, d.status === "passed" ? undefined : str(d.output, 600));
        break;
      }
      case "check_override":
        add(e, user(d.by), "check", "check.override", {}, [str(d.reason), str(d.detail)].filter(Boolean).join(" — "));
        break;
      case "review_comment":
        add(e, user(d.by), "review", d.proposed ? "review.proposed" : "review.commented", { where: `${String(d.path)}${d.line ? `:${String(d.line)}` : ""}` }, str(d.text));
        break;
      case "review_requested":
        add(e, user(d.by), "review", d.agent ? "review.requestedAgent" : "review.requested", d.agent ? { agent: String(d.agent) } : {});
        break;
      case "review_comment_deleted":
        add(e, user(d.by), "review", d.path ? "review.deletedAt" : "review.deleted", d.path ? { path: String(d.path) } : {});
        break;
      case "review_comment_status":
        add(e, user(d.by), "review", d.proposed && d.from === "proposed" ? (d.status === "open" ? "review.accepted" : "review.dismissed") : d.status === "resolved" ? "review.resolved" : "review.reopened", { where: `${String(d.path)}${d.line ? `:${String(d.line)}` : ""}` });
        break;
      case "task_deleted":
        add(e, user(d.by), "coordination", "task.deleted", {}, str(d.title));
        break;
      case "delivery": {
        const action = String(d.action);
        if (d.failed) {
          add(e, user(d.by), "delivery", "delivery.failed", { action, ...(d.mount ? { mount: String(d.mount) } : {}) }, str(d.message));
          break;
        }
        add(e, user(d.by), "delivery", DELIVERY.includes(action) ? `delivery.${action}` : "delivery.other", { action, ...(d.mount ? { mount: String(d.mount) } : {}) }, str(d.message ?? d.title));
        break;
      }
      case "budget_warning":
      case "budget_reached": {
        const scope = d.scope === "week" ? "week" : "session";
        const pct = Number(d.limit) > 0 ? Math.round((Number(d.used) / Number(d.limit)) * 100) : 0;
        if (e.kind === "budget_warning") add(e, { kind: "system" }, "agent", "budget.warning", { scope, pct });
        else add(e, { kind: "system" }, "agent", d.mode === "stop" ? "budget.reachedStop" : "budget.reachedWarn", { scope });
        break;
      }
      case "race_kept": {
        const gone = ((d.discarded as { agent?: string; title?: string }[] | undefined) ?? []).map((x) => x.agent ?? "?").join(", ");
        add(e, user(d.by), "delivery", gone ? "race.keptDiscarded" : "race.kept", gone ? { discarded: gone } : {});
        break;
      }
      case "handoff_decided":
        add(e, user(d.by), "coordination", d.decision === "approve" ? "handoff.approved" : "handoff.refused", { kind: d.kind === "contract" ? "contract" : "message" }, [str(d.summary), str(d.reason)].filter(Boolean).join(" — "));
        break;
      case "update": {
        const u = d as { sessionUpdate?: string; kind?: string };
        if (u.sessionUpdate === "tool_call") tools[u.kind ?? "other"] = (tools[u.kind ?? "other"] ?? 0) + 1;
        break;
      }
      case "turn_end": {
        const total = Object.values(tools).reduce((n, x) => n + x, 0);
        const byKind: Record<string, number> = {};
        for (const [k, n] of Object.entries(tools)) {
          const kind = (TOOL_KINDS as readonly string[]).includes(k) ? k : "other";
          byKind[kind] = (byKind[kind] ?? 0) + n;
        }
        add(e, { kind: "agent" }, "agent", total ? "turn.endTools" : "turn.end", total ? { count: total, tools: byKind } : {});
        tools = {};
        break;
      }
      case "error":
        add(e, { kind: "system" }, "agent", "error", {}, str(d.message, 300));
        break;
      case "interrupted":
        add(e, { kind: "system" }, "agent", "interrupted", {}, str(d.reason));
        break;
    }
  }
  return out;
}

const stamp = (ts: number) => new Date(ts).toISOString().slice(0, 16).replace("T", " ");

/** Words of the Markdown export, in the language of the reader. */
export interface AuditMarkdownLabels {
  heading: (title: string) => string;
  generated: (when: string) => string;
  none: string;
}

/** Markdown of a timeline, oldest first, for export. Times are UTC. `text` turns an entry into its sentence (the protocol has no words of its own). */
export function auditMarkdown(title: string, sections: { title: string; entries: AuditEntry[] }[], opts: { text: (e: AuditEntry) => string; labels: AuditMarkdownLabels; generatedAt?: number }): string {
  const labels = opts.labels;
  const lines = [`# ${labels.heading(title)}`, "", `_${labels.generated(stamp(opts.generatedAt ?? Date.now()))}_`, ""];
  for (const s of sections) {
    lines.push(`## ${s.title}`, "");
    if (!s.entries.length) lines.push(`_${labels.none}_`, "");
    for (const e of s.entries) {
      lines.push(`- \`${stamp(e.ts)}\` ${opts.text(e)}`);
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

/** The words of a pull request description, supplied by the caller (the protocol has none of its own, so it follows the interface language). */
export type PrKey = "heading" | "someone" | "session" | "initialRequest" | "counts" | "approvals" | "review" | "checks" | "checkLine" | "stale" | "override" | "overrideBy" | "generated" | "status.passed" | "status.failed" | "status.timeout" | "status.error" | "status.running";
export type PrText = (key: PrKey, params?: Record<string, string | number>) => string;

/**
 * A pull request description written from what the logs say happened: who asked for what, which approvals a human gave,
 * what the checks said, and whether anyone went around them. Nothing is invented: every line is a count or a quote of the log.
 */
export function buildPrBody(o: { title: string; description?: string; sessions: { title: string; events: Ev[] }[] }, who: Who, tr: PrText): string {
  const lines: string[] = [];
  if (o.description?.trim()) lines.push(o.description.trim(), "");
  lines.push(`## ${tr("heading")}`, "");
  for (const s of o.sessions) {
    const f = sessionFacts(s.events);
    const askers = [...new Set(f.prompts.map((p) => (p.by ? who(p.by) : tr("someone"))))];
    lines.push(`### ${s.title || tr("session")}`, "");
    if (f.prompts[0]) {
      const quote = `${f.prompts[0].text.replace(/\s+/g, " ").slice(0, 200)}${f.prompts[0].text.length > 200 ? "…" : ""}`;
      lines.push(`- ${tr("initialRequest", { askers: askers.join(", "), quote })}`);
    }
    lines.push(`- ${tr("counts", { prompts: f.prompts.length, turns: f.turns, calls: f.toolCalls })}`);
    const a = f.approvals;
    lines.push(`- ${tr("approvals", { allowed: a.allowed, refused: a.refused, byRule: a.byRule, refusedByRule: a.refusedByRule })}`);
    if (f.reviewComments) lines.push(`- ${tr("review", { count: f.reviewComments })}`);
    if (f.checks.length) {
      lines.push(`- ${tr("checks")}`);
      for (const c of f.checks) lines.push(`  - ${c.status === "passed" ? "✅" : c.status === "running" ? "⏳" : "❌"} ${c.name}${c.mount ? ` (${c.mount})` : ""} — ${tr(`status.${c.status}` as PrKey)}${c.stale ? `, ${tr("stale")}` : ""}`);
    }
    for (const ov of f.overrides) lines.push(`- ⚠️ ${tr("override", { by: ov.by ? tr("overrideBy", { by: who(ov.by) }) : "", reason: ov.reason })}`);
    lines.push("");
  }
  lines.push(`<sub>${tr("generated")}</sub>`);
  return `${lines.join("\n")}\n`;
}
