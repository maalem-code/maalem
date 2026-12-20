import { describe, expect, test } from "bun:test";
import { agentId, DEFAULT_AGENT } from "./ids.js";
import { canUseMode, isUnattendedMode } from "./recipes.js";
import { CORE_SETTINGS } from "./settings.js";

describe("agentId", () => {
  test("accepts what extensions declare", () => {
    for (const ok of ["claude-code", "gemini", "a", "x1-y2"]) expect(agentId.safeParse(ok).success).toBe(true);
  });
  test("refuses anything that could escape a path or a selector", () => {
    for (const bad of ["", "-x", "A", "a b", "a/b", "../x", "a".repeat(42), "a_b"]) expect(agentId.safeParse(bad).success).toBe(false);
  });
  test("the default agent is a valid id and the setting's default", () => {
    expect(agentId.safeParse(DEFAULT_AGENT).success).toBe(true);
    expect(CORE_SETTINGS.find((s) => s.key === "sessions.defaultAgent")?.default).toBe(DEFAULT_AGENT);
  });
});

describe("unattended modes", () => {
  test("auto and bypassPermissions act without asking, the others do not", () => {
    expect(isUnattendedMode("auto")).toBe(true);
    expect(isUnattendedMode("bypassPermissions")).toBe(true);
    for (const m of ["default", "plan", "acceptEdits", "", undefined, null, 3]) expect(isUnattendedMode(m)).toBe(false);
  });
  test("only admins may use them", () => {
    expect(canUseMode("auto", false)).toBe(false);
    expect(canUseMode("bypassPermissions", false)).toBe(false);
    expect(canUseMode("auto", true)).toBe(true);
    expect(canUseMode("plan", false)).toBe(true);
    expect(canUseMode(undefined, false)).toBe(true);
  });
});
