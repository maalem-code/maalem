import { describe, expect, test } from "bun:test";
import { resolveSetting, settingShownIn, type SettingDef } from "./settings.js";

const def = (scopes: SettingDef["scopes"]): SettingDef => ({ key: "k", type: "string", default: "d", scopes, category: "c", label: "l", description: "" }) as unknown as SettingDef;
const all = def(["application", "user", "workspace"]);

describe("settings resolution", () => {
  test("workspace beats user beats application beats default", () => {
    expect(resolveSetting(all, { application: { k: "a" }, user: { k: "u" }, workspace: { k: "w" } })).toEqual({ value: "w", from: "workspace" });
    expect(resolveSetting(all, { application: { k: "a" }, user: { k: "u" } })).toEqual({ value: "u", from: "user" });
    expect(resolveSetting(all, { application: { k: "a" } })).toEqual({ value: "a", from: "application" });
    expect(resolveSetting(all, {})).toEqual({ value: "d", from: "default" });
  });
  test("a scope the setting does not accept is ignored", () => {
    expect(resolveSetting(def(["application"]), { application: { k: "a" }, workspace: { k: "w" } }).value).toBe("a");
  });
});

describe("what a tab shows", () => {
  const layers = { application: { k: "a" }, user: { k: "u" }, workspace: { k: "w" } };
  test("a tab shows its own value, else the scopes below it, never the ones above", () => {
    expect(settingShownIn(all, "application", layers)).toBe("a");
    expect(settingShownIn(all, "user", layers)).toBe("u");
    expect(settingShownIn(all, "workspace", layers)).toBe("w");
    expect(settingShownIn(all, "user", { application: { k: "a" }, workspace: { k: "w" } })).toBe("a");
    expect(settingShownIn(all, "application", { user: { k: "u" } })).toBe("d");
  });
  test("on the workspace tab the user's value comes before the application's", () => {
    expect(settingShownIn(all, "workspace", { application: { k: "a" }, user: { k: "u" } })).toBe("u");
  });
});

describe("admin predicate and override reason", () => {
  test("isAdminRole is true for admin only", async () => {
    const { isAdminRole } = await import("./ids.js");
    expect(isAdminRole("admin")).toBe(true);
    expect(isAdminRole("member")).toBe(false);
    expect(isAdminRole(undefined)).toBe(false);
  });
  test("the merge schema enforces the shared reason length", async () => {
    const { ClientMessage } = await import("./client.js");
    const { OVERRIDE_REASON_MIN, OVERRIDE_REASON_MAX } = await import("./ids.js");
    const base = { t: "delivery_merge", session: "s", mount: "m", message: "x" };
    expect(ClientMessage.safeParse({ ...base, override: "a".repeat(OVERRIDE_REASON_MIN - 1) }).success).toBe(false);
    expect(ClientMessage.safeParse({ ...base, override: "a".repeat(OVERRIDE_REASON_MIN) }).success).toBe(true);
    expect(ClientMessage.safeParse({ ...base, override: "a".repeat(OVERRIDE_REASON_MAX + 1) }).success).toBe(false);
  });
});
