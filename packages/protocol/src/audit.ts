import type { CheckResult } from "./checks.js";
import { foldChecks } from "./checks.js";
import { isEventKind, type TypedEvent } from "./events.js";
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

/** The entry in its typed form, or undefined for a kind this version does not know (or a payload that is not an object). A missing payload reads as empty. */
function asTyped(e: Ev): TypedEvent | undefined {
  if (!isEventKind(e.kind)) return undefined;
  const data = e.data ?? {};
  return typeof data === "object" ? ({ seq: e.seq, ts: e.ts, kind: e.kind, data } as TypedEvent) : undefined;
}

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
    const t = asTyped(e);
    if (!t) continue; // a kind this version does not know, or a payload that is not an object
    switch (t.kind) {
      case "user_prompt":
        add(e, user(t.data.by), "prompt", "prompt.sent", {}, str(t.data.text));
        break;
      case "prompt_queued":
        add(e, user(t.data.by), "prompt", "prompt.queued", {}, str(t.data.text));
        break;
      case "prompt_dequeued":
        if (t.data.reason === "cancelled") add(e, user(t.data.by), "prompt", "prompt.dequeued");
        break;
      case "permission": {
        const title = toolTitle(t.data.toolCall);
        asked.set(String(t.data.id), { title: title ?? "", options: t.data.options ?? [] });
        add(e, { kind: "agent" }, "approval", "approval.asked", { title: title ?? "" });
        break;
      }
      case "permission_resolved": {
        const q = asked.get(String(t.data.id));
        const chosen = q?.options.find((o) => o.optionId === t.data.optionId);
        const code = !t.data.optionId ? "approval.cancelled" : chosen?.kind.startsWith("reject") ? "approval.refused" : "approval.allowed";
        add(e, user(t.data.by), "approval", code, { title: q?.title ?? "" }, str(t.data.reason));
        break;
      }
      case "auto_approved":
      case "auto_denied": {
        const r = t.data.rule;
        if (!r) break;
        add(e, { kind: "rule", id: r.id }, "approval", t.kind === "auto_approved" ? "approval.ruleAllowed" : "approval.ruleRefused", { tool: r.tool, scope: r.scope, action: r.action, title: toolTitle(t.data.toolCall) ?? "" });
        break;
      }
      case "check_started":
        checks.set(String(t.data.runId), { name: String(t.data.name ?? ""), mount: String(t.data.mount ?? "") });
        add(e, user(t.data.by), "check", "check.started", { check: String(t.data.name ?? "") }, str(t.data.command, 200));
        break;
      case "check_finished": {
        const c = checks.get(String(t.data.runId));
        add(e, { kind: "system" }, "check", "check.finished", { check: c?.name ?? "?", status: String(t.data.status) }, t.data.status === "passed" ? undefined : str(t.data.output, 600));
        break;
      }
      case "check_override":
        add(e, user(t.data.by), "check", "check.override", {}, [str(t.data.reason), str(t.data.detail)].filter(Boolean).join(" — "));
        break;
      case "review_comment":
        add(e, user(t.data.by), "review", t.data.proposed ? "review.proposed" : "review.commented", { where: `${String(t.data.path)}${t.data.line ? `:${String(t.data.line)}` : ""}` }, str(t.data.text));
        break;
      case "review_requested":
        add(e, user(t.data.by), "review", t.data.agent ? "review.requestedAgent" : "review.requested", t.data.agent ? { agent: String(t.data.agent) } : {});
        break;
      case "review_comment_deleted":
        add(e, user(t.data.by), "review", t.data.path ? "review.deletedAt" : "review.deleted", t.data.path ? { path: String(t.data.path) } : {});
        break;
      case "review_comment_status":
        add(e, user(t.data.by), "review", t.data.proposed && t.data.from === "proposed" ? (t.data.status === "open" ? "review.accepted" : "review.dismissed") : t.data.status === "resolved" ? "review.resolved" : "review.reopened", { where: `${String(t.data.path)}${t.data.line ? `:${String(t.data.line)}` : ""}` });
        break;
      case "task_deleted":
        add(e, user(t.data.by), "coordination", "task.deleted", {}, str(t.data.title));
        break;
      case "delivery": {
        const action = String(t.data.action);
        if (t.data.failed) {
          add(e, user(t.data.by), "delivery", "delivery.failed", { action, ...(t.data.mount ? { mount: String(t.data.mount) } : {}) }, str(t.data.message));
          break;
        }
        add(e, user(t.data.by), "delivery", DELIVERY.includes(action) ? `delivery.${action}` : "delivery.other", { action, ...(t.data.mount ? { mount: String(t.data.mount) } : {}) }, str(t.data.message ?? t.data.title));
        break;
      }
      case "budget_warning":
      case "budget_reached": {
        const scope = t.data.scope === "week" ? "week" : "session";
        const pct = Number(t.data.limit) > 0 ? Math.round((Number(t.data.used) / Number(t.data.limit)) * 100) : 0;
        if (t.kind === "budget_warning") add(e, { kind: "system" }, "agent", "budget.warning", { scope, pct });
        else add(e, { kind: "system" }, "agent", t.data.mode === "stop" ? "budget.reachedStop" : "budget.reachedWarn", { scope });
        break;
      }
      case "race_kept": {
        const gone = (t.data.discarded ?? []).map((x) => x.agent ?? "?").join(", ");
        add(e, user(t.data.by), "delivery", gone ? "race.keptDiscarded" : "race.kept", gone ? { discarded: gone } : {});
        break;
      }
      case "handoff_decided":
        add(e, user(t.data.by), "coordination", t.data.decision === "approve" ? "handoff.approved" : "handoff.refused", { kind: t.data.kind === "contract" ? "contract" : "message" }, [str(t.data.summary), str(t.data.reason)].filter(Boolean).join(" — "));
        break;
      case "update": {
        const u = t.data;
        if (u.sessionUpdate === "tool_call") { const k = u.kind ?? "other"; tools[k] = (tools[k] ?? 0) + 1; }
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
        add(e, { kind: "system" }, "agent", "error", {}, str(t.data.message, 300));
        break;
      case "interrupted":
        add(e, { kind: "system" }, "agent", "interrupted", {}, str(t.data.reason));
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
    const t = asTyped(e);
    if (!t) continue;
    switch (t.kind) {
      case "user_prompt":
        f.prompts.push({ text: String(t.data.text ?? ""), ...(typeof t.data.by === "string" ? { by: t.data.by } : {}) });
        break;
      case "permission":
        options.set(String(t.data.id), t.data.options ?? []);
        break;
      case "permission_resolved": {
        if (!t.data.optionId) break;
        const chosen = options.get(String(t.data.id))?.find((o) => o.optionId === t.data.optionId);
        if (chosen?.kind.startsWith("reject")) f.approvals.refused++;
        else f.approvals.allowed++;
        break;
      }
      case "auto_approved":
        if (t.data.rule) f.approvals.byRule++;
        break;
      case "auto_denied":
        if (t.data.rule) f.approvals.refusedByRule++;
        break;
      case "review_comment":
        if (!t.data.proposed) f.reviewComments++;
        break;
      case "turn_end":
        f.turns++;
        break;
      case "update":
        if (t.data.sessionUpdate === "tool_call") f.toolCalls++;
        break;
      case "check_override":
        f.overrides.push({ reason: String(t.data.reason ?? ""), ...(typeof t.data.by === "string" ? { by: t.data.by } : {}) });
        break;
      case "delivery":
        f.deliveries.push({ action: String(t.data.action), ...(typeof t.data.by === "string" ? { by: t.data.by } : {}) });
        break;
    }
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
