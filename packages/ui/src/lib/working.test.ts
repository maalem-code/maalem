import { describe, expect, test } from "vitest";
import { setLocale } from "@/i18n";
import { elapsed, glyphAt, GLYPHS, VERBS, VERBS_EN, verbAt } from "./working";

describe("working indicator", () => {
  test("the glyph goes back and forth", () => {
    const seq = Array.from({ length: 10 }, (_, i) => glyphAt(i)).join("");
    expect(seq).toBe("·✢✳✶✻✽✻✶✳✢");
    expect(glyphAt(10)).toBe(GLYPHS[0]);
  });
  test("the verb is stable within a step, changes between steps and visits them all", () => {
    expect(verbAt(5000, 5000)).toBe(verbAt(5000, 8999));
    expect(verbAt(5000, 5000)).not.toBe(verbAt(5000, 9000));
    const seen = new Set(Array.from({ length: VERBS.length }, (_, i) => verbAt(0, i * 4000)));
    expect(seen.size).toBe(VERBS.length);
  });
  test("English has its own verbs, chosen by the current language", () => {
    expect(VERBS_EN).toHaveLength(VERBS.length);
    expect(VERBS.includes(verbAt(0, 0))).toBe(true);
    setLocale("en");
    try {
      expect(VERBS_EN.includes(verbAt(0, 0))).toBe(true);
      const seen = new Set(Array.from({ length: VERBS_EN.length }, (_, i) => verbAt(0, i * 4000)));
      expect(seen.size).toBe(VERBS_EN.length);
    } finally {
      setLocale("fr");
    }
  });
  test("elapsed time reads naturally", () => {
    expect(elapsed(7_400)).toBe("7 s");
    expect(elapsed(65_000)).toBe("1 min 05 s");
    expect(elapsed(3_720_000)).toBe("1 h 02 min");
    expect(elapsed(-5)).toBe("0 s");
  });
});
