import { CORE_SETTINGS } from "@maalem/protocol";
import { describe, expect, it } from "vitest";
import { en } from "./en";
import { fr } from "./fr";
import { i18n } from "./index";

const at = (o: unknown, path: string): unknown => path.split(".").reduce<unknown>((x, k) => (x && typeof x === "object" ? (x as Record<string, unknown>)[k] : undefined), o);
const CATEGORIES = ["appearance", "sessions", "review", "coordination", "checks", "budgets", "security", "updates", "preview"];

describe("core settings messages", () => {
  for (const d of CORE_SETTINGS) {
    it(`${d.key} is translated and French matches the registry`, () => {
      const base = `settingDefs.${d.key}`;
      for (const [m, name] of [[fr, "fr"], [en, "en"]] as const) {
        expect(typeof at(m, `${base}.label`), `${name} label`).toBe("string");
        expect(typeof at(m, `${base}.description`), `${name} description`).toBe("string");
        if (d.type === "enum") for (const o of d.options) expect(typeof at(m, `${base}.options.${o.value}`), `${name} option ${o.value}`).toBe("string");
      }
      expect(at(fr, `${base}.label`)).toBe(d.label);
      expect(at(fr, `${base}.description`)).toBe(d.description);
      if (d.type === "enum") for (const o of d.options) expect(at(fr, `${base}.options.${o.value}`)).toBe(o.label);
      // the message compiler must render it unchanged (no stray syntax such as @ or |)
      expect(i18n.global.t(`${base}.description`, {}, { locale: "fr" })).toBe(d.description);
      expect(i18n.global.t(`${base}.description`, {}, { locale: "en" })).toBe(at(en, `${base}.description`));
    });
  }
  it("every category has a message in both languages", () => {
    for (const c of CATEGORIES) for (const m of [fr, en]) expect(typeof at(m, `settingCategories.${c}`)).toBe("string");
    const used = new Set(CORE_SETTINGS.map((d) => d.category));
    expect(used.size).toBe(CATEGORIES.length);
  });
});
