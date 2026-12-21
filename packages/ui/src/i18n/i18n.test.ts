import { describe, expect, it } from "vitest";
import { createI18n } from "vue-i18n";
import { en } from "./en";
import { fr } from "./fr";
import { resolveLocale } from "./index";

const keys = (o: object, p = ""): string[] => Object.entries(o).flatMap(([k, v]) => (typeof v === "string" ? [p + k] : keys(v as object, `${p}${k}.`)));
const vars = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(",");
const flat = (o: object, p = ""): Record<string, string> => Object.fromEntries(Object.entries(o).flatMap(([k, v]) => (typeof v === "string" ? [[p + k, v]] : Object.entries(flat(v as object, `${p}${k}.`)))));

describe("messages", () => {
  it("English has exactly the keys French has", () => {
    expect(keys(en).sort()).toEqual(keys(fr).sort());
  });
  it("a message takes the same variables in every language", () => {
    const a = flat(fr), b = flat(en);
    for (const k of Object.keys(a)) expect(vars(b[k]!), k).toBe(vars(a[k]!));
  });
  it("every message compiles (a bare @ or | breaks the page that shows it)", () => {
    const i18n = createI18n({ legacy: false, locale: "fr", messages: { fr, en } as never, missingWarn: false }) as unknown as { global: { t: (k: string, p: object, o: object) => string } };
    for (const loc of ["fr", "en"] as const)
      for (const k of Object.keys(flat(loc === "fr" ? fr : en))) expect(() => i18n.global.t(k, { count: 1 }, { locale: loc }), `${loc}:${k}`).not.toThrow();
  });
  it("no message is empty", () => {
    for (const m of [fr, en]) for (const v of Object.values(flat(m))) expect(v.trim()).not.toBe("");
  });
});

describe("resolveLocale", () => {
  it("honours an explicit choice, else the browser's first known language, else French", () => {
    expect(resolveLocale("en", ["fr-FR"])).toBe("en");
    expect(resolveLocale("auto", ["de-DE", "en-GB", "fr"])).toBe("en");
    expect(resolveLocale(undefined, ["de"])).toBe("en");
    expect(resolveLocale("klingon", [])).toBe("en");
    expect(resolveLocale("auto", ["fr-CH"])).toBe("fr");
  });
});
