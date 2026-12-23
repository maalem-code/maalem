import type { SessionEvent, SessionSummary } from "@maalem/protocol";
import { describe, expect, it } from "vitest";
import { ago, meterLabel, poolLabel, choiceLabel, choiceName, fmtCost, fmtTokens, newestFirst, optionOf, sessionMeta, windowLabel } from "./sessionmeta";

const ev = (seq: number, kind: string, data: unknown) => ({ seq, ts: 0, kind, data }) as SessionEvent;
const model = (v: string) => ({ id: "model", name: "Model", category: "model", type: "select", currentValue: v, options: [{ value: "default", name: "Default (recommended)", description: "Opus 5.5" }, { value: "sonnet", name: "Sonnet 5.5" }] });

describe("sessionMeta", () => {
  it("keeps the latest options, usage and cost, and sums tokens of turns", () => {
    const m = sessionMeta([
      ev(1, "session_created", { configOptions: [model("default")] }),
      ev(2, "update", { sessionUpdate: "usage_update", used: 100, size: 1000, cost: { amount: 0.5, currency: "USD" }, _meta: { "_claude/model": "claude-opus-5-5" } }),
      ev(3, "turn_end", { stopReason: "end_turn", usage: { inputTokens: 10, outputTokens: 5, cachedReadTokens: 100, cachedWriteTokens: 1, totalTokens: 116 } }),
      ev(4, "update", { sessionUpdate: "config_option_update", configOptions: [model("sonnet")] }),
      ev(5, "update", { sessionUpdate: "usage_update", used: 300, size: 1000, cost: { amount: 0.9, currency: "USD" } }),
      ev(6, "turn_end", { stopReason: "end_turn", usage: null, quota: { token_count: { inputTokens: 4, outputTokens: 6, cachedInputTokens: 0, cachedWriteTokens: 0, totalTokens: 10 } } }),
    ]);
    expect(optionOf(m, "model")!.currentValue).toBe("sonnet");
    expect(m).toMatchObject({ contextUsed: 300, contextSize: 1000, cost: { amount: 0.9, currency: "USD" }, modelId: "claude-opus-5-5", turns: 2 });
    expect(m.tokens).toEqual({ input: 14, output: 11, cacheRead: 100, cacheWrite: 1, total: 126 });
  });
  it("is empty without events", () => expect(sessionMeta([]).options).toEqual([]));
  it("flattens grouped select options", () => {
    const m = sessionMeta([ev(1, "update", { sessionUpdate: "config_option_update", configOptions: [{ id: "x", name: "X", type: "select", currentValue: "b", options: [{ group: "g", name: "G", options: [{ value: "a", name: "A" }, { value: "b", name: "B" }] }] }] })]);
    expect(m.options[0]!.options.map((o) => o.value)).toEqual(["a", "b"]);
  });
});

describe("suggestion", () => {
  const sug = (t: string | null) => ev(1, "update", { sessionUpdate: "prompt_suggestions_update", suggestions: t === null ? [] : [{ prompt: [{ type: "text", text: t }] }] });
  it("keeps the latest suggestion until the user speaks or it is withdrawn", () => {
    expect(sessionMeta([sug("Oui, pousse")]).suggestion).toBe("Oui, pousse");
    expect(sessionMeta([sug("a"), sug(null)]).suggestion).toBeUndefined();
    expect(sessionMeta([sug("a"), ev(2, "user_prompt", { text: "x" })]).suggestion).toBeUndefined();
  });
});

describe("labels", () => {
  it("names the model behind the default choice", () => {
    const o = sessionMeta([ev(1, "session_created", { configOptions: [model("default")] })]).options[0]!;
    expect(choiceName(o)).toBe("Opus 5.5");
    expect(choiceLabel("model", o.options[0]!)).toBe("Par défaut (Opus 5.5)");
    expect(choiceLabel("mode", { value: "default", name: "Manual" })).toBe("Manuel");
  });
  it("says how old an answer is, only once it is not fresh", () => {
    const now = 10_000_000;
    expect(ago(now - 60_000, now)).toBe("");
    expect(ago(now - 5 * 60_000, now)).toBe("il y a 5 min");
    expect(ago(now - 3 * 3600_000, now)).toBe("il y a 3 h");
    expect(ago(now - 2 * 86400_000, now)).toMatch(/\d/);
  });
  it("formats numbers", () => {
    expect(fmtTokens(950)).toBe("950");
    expect(fmtTokens(134_915)).toBe("135 k");
    expect(fmtTokens(1_000_000)).toBe("1 M");
    expect(fmtTokens(12_300)).toBe("12,3 k");
    expect(fmtCost({ amount: 1.1455, currency: "USD" })).toMatch(/1,15/);
    expect(windowLabel("PT5H")).toBe("5 h");
    expect(windowLabel("P7D")).toBe("7 j");
    expect(windowLabel(null)).toBe("");
    expect(poolLabel("plan")).toBe("Forfait");
    expect(poolLabel("seven_day_fable", "Fable weekly")).toBe("Fable · hebdomadaire");
    expect(meterLabel("five_hour", "5-hour limit")).toBe("Limite sur 5 h");
    expect(meterLabel("x", "Custom")).toBe("Custom");
  });
});

describe("newestFirst", () => {
  it("sorts a copy, by creation", () => {
    const list = [1, 3, 2].map((createdAt) => ({ id: String(createdAt), createdAt }) as SessionSummary);
    expect(newestFirst(list).map((s) => s.id)).toEqual(["3", "2", "1"]);
    expect(list[0]!.id).toBe("1");
  });
});
