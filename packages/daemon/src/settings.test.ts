import { describe, expect, it } from "bun:test";
import { CORE_SETTINGS, resolveSetting, type SettingDef, validateSetting } from "@maalem/protocol";
import { MIGRATIONS, Store } from "./store.js";
import { existsSync, mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const def = (key: string) => CORE_SETTINGS.find((d) => d.key === key)!;
const num: SettingDef = { key: "x.n", label: "", description: "", category: "", scopes: ["application", "user", "workspace"], type: "number", default: 5, min: 1, max: 10 };

describe("setting validation", () => {
  it("accepts good values and refuses bad ones", () => {
    expect(validateSetting(num, 7)).toBe(7);
    expect(() => validateSetting(num, 11)).toThrow("entre 1 et 10");
    expect(() => validateSetting(num, "7")).toThrow("nombre");
    expect(() => validateSetting(num, NaN)).toThrow();
    expect(validateSetting(def("update.autoCheck"), false)).toBe(false);
    expect(() => validateSetting(def("update.autoCheck"), "yes")).toThrow();
    expect(validateSetting(def("ui.codeFontFamily"), "JetBrains Mono")).toBe("JetBrains Mono");
    expect(() => validateSetting(def("ui.codeFontFamily"), "a\nb")).toThrow("contrôle");
    expect(() => validateSetting(def("ui.codeFontFamily"), "x".repeat(101))).toThrow();
    const en: SettingDef = { key: "x.e", label: "", description: "", category: "", scopes: ["user"], type: "enum", default: "a", options: [{ value: "a", label: "A" }, { value: "b", label: "B" }] };
    expect(validateSetting(en, "b")).toBe("b");
    expect(() => validateSetting(en, "c")).toThrow("inconnue");
  });
});

describe("setting resolution", () => {
  it("applies default < application < user < workspace", () => {
    expect(resolveSetting(num, {})).toEqual({ value: 5, from: "default" });
    expect(resolveSetting(num, { application: { "x.n": 6 } })).toEqual({ value: 6, from: "application" });
    expect(resolveSetting(num, { application: { "x.n": 6 }, user: { "x.n": 7 } })).toEqual({ value: 7, from: "user" });
    expect(resolveSetting(num, { application: { "x.n": 6 }, user: { "x.n": 7 }, workspace: { "x.n": 8 } })).toEqual({ value: 8, from: "workspace" });
  });
  it("ignores scopes a setting does not declare", () => {
    // the zoom is personal: an application or workspace value for it (a hand-edited database, say) is not used
    expect(resolveSetting(def("ui.zoom"), { application: { "ui.zoom": 150 }, workspace: { "ui.zoom": 150 } })).toEqual({ value: 100, from: "default" });
    expect(resolveSetting(def("ui.zoom"), { user: { "ui.zoom": 120 } })).toEqual({ value: 120, from: "user" });
  });
  it("has unique keys and valid defaults", () => {
    expect(new Set(CORE_SETTINGS.map((d) => d.key)).size).toBe(CORE_SETTINGS.length);
    for (const d of CORE_SETTINGS) expect(validateSetting(d, d.default)).toBe(d.default);
  });
});

describe("settings storage", () => {
  it("keeps each scope and owner apart, and resets with null", () => {
    const store = new Store(mkdtempSync(path.join(os.tmpdir(), "maalem-set-")));
    store.setSetting("application", "", "update.autoCheck", false);
    store.setSetting("user", "u1", "ui.zoom", 120);
    store.setSetting("user", "u2", "ui.zoom", 90);
    store.setSetting("workspace", "w1", "sessions.defaultAgent", "x");
    store.setSetting("user", "u1", "ui.zoom", 130); // overwrite
    expect(store.settingsOf("application", "")).toEqual({ "update.autoCheck": false });
    expect(store.settingsOf("user", "u1")).toEqual({ "ui.zoom": 130 });
    expect(store.settingsOf("user", "u2")).toEqual({ "ui.zoom": 90 });
    expect(store.allWorkspaceSettings()).toEqual({ w1: { "sessions.defaultAgent": "x" } });
    store.setSetting("user", "u1", "ui.zoom", null);
    expect(store.settingsOf("user", "u1")).toEqual({});
  });
});

describe("schema versions", () => {
  it("refuses data written by a newer version", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "maalem-newer-"));
    const first = new Store(dir);
    first.close();
    const { Database } = require("bun:sqlite") as typeof import("bun:sqlite");
    const db = new Database(path.join(dir, "maalem.db"));
    db.exec("PRAGMA user_version = 9999");
    db.close();
    expect(() => new Store(dir)).toThrow("newer Maalem");
  });
  it("backs up existing data before migrating it", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "maalem-backup-"));
    const { Database } = require("bun:sqlite") as typeof import("bun:sqlite");
    const fresh = new Store(dir);
    fresh.setSetting("application", "", "update.autoCheck", false);
    fresh.close();
    // pretend the data predates the last migration
    const db = new Database(path.join(dir, "maalem.db"));
    const previous = MIGRATIONS.length - 1;
    const last = MIGRATIONS[previous];
    const sql = typeof last === "string" ? last : "";
    const table = /CREATE TABLE (\w+)/.exec(sql)?.[1];
    const column = /ALTER TABLE (\w+) ADD COLUMN (\w+)/.exec(sql);
    if (!table && !column) throw new Error("this test undoes the last migration: make it a plain CREATE TABLE or ADD COLUMN, or adapt the test");
    db.exec(`${table ? `DROP TABLE ${table}` : `ALTER TABLE ${column![1]} DROP COLUMN ${column![2]}`}; PRAGMA user_version = ${previous}`); // undo the last migration
    db.close();
    const upgraded = new Store(dir);
    expect(existsSync(path.join(dir, `maalem.db.before-v${previous}`))).toBe(true);
    expect(upgraded.settingsOf("application", "")).toEqual({ "update.autoCheck": false }); // existing data survives the migration
    expect(upgraded.listChecks()).toEqual([]);
    upgraded.close();
  });
});
