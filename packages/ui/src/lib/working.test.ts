import { describe, expect, test } from "vitest";
import { elapsed, glyphAt, GLYPHS, VERBS, verbAt } from "./working";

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
  test("elapsed time reads naturally", () => {
    expect(elapsed(7_400)).toBe("7 s");
    expect(elapsed(65_000)).toBe("1 min 05 s");
    expect(elapsed(3_720_000)).toBe("1 h 02 min");
    expect(elapsed(-5)).toBe("0 s");
  });
});
