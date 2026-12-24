import { formatTag, locale, t } from "@/i18n";
import type { SessionEvent, SessionSummary } from "@maalem/protocol";

export interface ConfigChoice {
  value: string;
  name: string;
  description?: string;
}
export interface ConfigOption {
  id: string;
  name: string;
  category?: string;
  description?: string;
  type: "select" | "boolean";
  currentValue: string | boolean;
  options: ConfigChoice[];
}

export interface SessionMeta {
  options: ConfigOption[];
  /** Context window: tokens in use / size. */
  contextUsed?: number;
  contextSize?: number;
  /** Cumulative cost of the session as the agent reports it. */
  cost?: { amount: number; currency: string };
  /** The model that actually answered (`claude-sonnet-5-5`), which can differ from the chosen alias. */
  modelId?: string;
  tokens: { input: number; output: number; cacheRead: number; cacheWrite: number; total: number };
  turns: number;
  /** The agent's guess at what the user will say next, until they say something. */
  suggestion?: string;
  /** What the agent process was allowed to reach when it last started (`mode: off` = nothing is restricted). */
  confinement?: { mode: "files" | "off"; writable?: string[]; denyRead?: string[] };
}

type Raw = Record<string, unknown>;
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

function parseOptions(raw: unknown): ConfigOption[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  return raw.flatMap((o: Raw): ConfigOption[] => {
    if (typeof o?.id !== "string") return [];
    const type = o.type === "boolean" ? "boolean" : "select";
    // select options may be grouped: { group, name, options: [...] }
    const flat = (Array.isArray(o.options) ? (o.options as Raw[]) : []).flatMap((c) => (Array.isArray(c.options) ? (c.options as Raw[]) : [c]));
    return [
      {
        id: o.id,
        name: String(o.name ?? o.id),
        ...(typeof o.category === "string" ? { category: o.category } : {}),
        ...(typeof o.description === "string" ? { description: o.description } : {}),
        type,
        currentValue: (typeof o.currentValue === "boolean" ? o.currentValue : String(o.currentValue ?? "")) as string | boolean,
        options: flat.map((c) => ({ value: String(c.value), name: String(c.name ?? c.value), ...(typeof c.description === "string" ? { description: c.description } : {}) })),
      },
    ];
  });
}

/** What the header of a session shows, folded from its event log: options (model…), usage, cost. */
export function sessionMeta(events: SessionEvent[]): SessionMeta {
  const meta: SessionMeta = { options: [], tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 }, turns: 0 };
  for (const ev of events) {
    const d = ev.data as Raw | null;
    if (!d) continue;
    if (ev.kind === "user_prompt") delete meta.suggestion;
    if (ev.kind === "confinement") meta.confinement = { mode: d.mode === "files" ? "files" : "off", ...(Array.isArray(d.writable) ? { writable: d.writable.map(String) } : {}), ...(Array.isArray(d.denyRead) ? { denyRead: d.denyRead.map(String) } : {}) };
    if (ev.kind === "session_created" || ev.kind === "session_resumed") {
      const o = parseOptions(d.configOptions);
      if (o) meta.options = o;
    } else if (ev.kind === "update") {
      if (d.sessionUpdate === "config_option_update") {
        const o = parseOptions(d.configOptions);
        if (o) meta.options = o;
      } else if (d.sessionUpdate === "prompt_suggestions_update") {
        const first = (Array.isArray(d.suggestions) ? (d.suggestions as Raw[]) : [])[0];
        const t = (Array.isArray(first?.prompt) ? (first!.prompt as Raw[]) : []).flatMap((b) => (b.type === "text" && typeof b.text === "string" ? [b.text] : [])).join("");
        if (t.trim()) meta.suggestion = t.trim();
        else delete meta.suggestion;
      } else if (d.sessionUpdate === "usage_update") {
        meta.contextUsed = num(d.used);
        meta.contextSize = num(d.size);
        const cost = d.cost as Raw | undefined;
        if (cost && typeof cost.amount === "number") meta.cost = { amount: cost.amount, currency: String(cost.currency ?? "USD") };
        const model = (d._meta as Raw | undefined)?.["_claude/model"];
        if (typeof model === "string") meta.modelId = model;
      }
    } else if (ev.kind === "turn_end") {
      meta.turns++;
      const u = (d.usage ?? (d.quota as Raw | undefined)?.token_count) as Raw | null | undefined;
      if (u) {
        meta.tokens.input += num(u.inputTokens);
        meta.tokens.output += num(u.outputTokens);
        meta.tokens.cacheRead += num(u.cachedReadTokens ?? u.cachedInputTokens);
        meta.tokens.cacheWrite += num(u.cachedWriteTokens);
        meta.tokens.total += num(u.totalTokens) || num(u.inputTokens) + num(u.outputTokens) + num(u.cachedReadTokens ?? u.cachedInputTokens) + num(u.cachedWriteTokens);
      }
    }
  }
  return meta;
}

export const optionOf = (meta: SessionMeta, id: string) => meta.options.find((o) => o.id === id);
export const choiceName = (o: ConfigOption) => {
  const c = o.options.find((x) => x.value === String(o.currentValue));
  // "Default (recommended)" says nothing: its description names the model behind it
  return c ? (c.value === "default" && c.description ? c.description : c.name) : String(o.currentValue);
};

export function fmtTokens(n: number): string {
  const fr = (x: number, d: number) => x.toFixed(d).replace(/\.0$/, "").replace(".", locale.value === "fr" ? "," : ".");
  if (n >= 1_000_000) return `${fr(n / 1_000_000, n >= 10_000_000 ? 0 : 1)} M`;
  if (n >= 1_000) return `${fr(n / 1_000, n >= 100_000 ? 0 : 1)} k`;
  return String(n);
}
export const fmtCost = (c: { amount: number; currency: string }) =>
  new Intl.NumberFormat(formatTag.value, { style: "currency", currency: c.currency, minimumFractionDigits: 2, maximumFractionDigits: c.amount < 1 ? 3 : 2 }).format(c.amount);

const MODES = ["default", "acceptEdits", "plan", "auto", "bypassPermissions"];
const EFFORTS = ["default", "low", "medium", "high", "xhigh", "max"];
const OPTIONS = ["model", "effort", "mode", "fast", "ultracode"];
export function choiceLabel(optionId: string, c: ConfigChoice): string {
  if (optionId === "mode" && MODES.includes(c.value)) return t(`sessionMeta.mode.${c.value}`);
  if (optionId === "effort" && EFFORTS.includes(c.value)) return t(`sessionMeta.effort.${c.value}`);
  return c.value === "default" && c.description ? t("sessionMeta.defaultWith", { description: c.description }) : c.name;
}
export const optionLabel = (o: ConfigOption) => (OPTIONS.includes(o.id) ? t(`sessionMeta.option.${o.id}`) : o.name);

const POOLS = ["plan", "extra_usage"];
const METERS = ["five_hour", "seven_day", "seven_day_overage_included", "monthly_cap"];
/** The agent's labels are English: use ours for the pools and windows we know, its own wording for the rest. */
export const poolLabel = (id: string, label?: string | null) => (POOLS.includes(id) ? t(`sessionMeta.pool.${id}`) : label ? label.replace(/ weekly$/, t("sessionMeta.poolWeekly")) : id);
export const meterLabel = (id: string, label?: string | null) => (METERS.includes(id) ? t(`sessionMeta.meter.${id}`) : (label ?? id));

/** "il y a 12 min", "il y a 3 h", or the date once it is more than a day old; nothing while it is fresh (under 2 min). */
export function ago(ts: number, now = Date.now()): string {
  const s = Math.round((now - ts) / 1000);
  if (s < 120) return "";
  if (s < 3600) return t("sessionMeta.agoMinutes", { n: Math.floor(s / 60) });
  if (s < 86400) return t("sessionMeta.agoHours", { n: Math.floor(s / 3600) });
  return new Date(ts).toLocaleString(formatTag.value, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

/** "PT5H" -> "5 h", "P7D" -> "7 j" */
export function windowLabel(w?: string | null): string {
  const m = w?.match(/^P(?:(\d+)D)?(?:T(?:(\d+)H)?)?$/);
  if (!m) return "";
  return m[1] ? t("sessionMeta.windowDays", { n: m[1] }) : m[2] ? t("sessionMeta.windowHours", { n: m[2] }) : "";
}

/** Newest first: the list, and the session a page opens on. */
export const newestFirst = (list: SessionSummary[]) => [...list].sort((a, b) => b.createdAt - a.createdAt);

/** Options as the person chose them: a change still waiting for the turn to end shows as the current value. */
export function withPending(options: ConfigOption[], pending: Record<string, string | boolean> | undefined): ConfigOption[] {
  if (!pending) return options;
  return options.map((o) => (o.id in pending ? { ...o, currentValue: pending[o.id]! } : o));
}
