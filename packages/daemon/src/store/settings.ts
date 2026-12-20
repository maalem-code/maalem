import { Repo } from "./shared.js";

/** Setting values per scope (application, user, workspace). */
export class SettingsRepo extends Repo {
  settingsOf(scope: string, owner: string): Record<string, boolean | number | string> {
    const rows = this.db.query("SELECT key, value FROM settings WHERE scope = ? AND owner = ?").all(scope, owner) as { key: string; value: string }[];
    return Object.fromEntries(rows.map((r) => [r.key, JSON.parse(r.value)]));
  }

  /** Every workspace's settings, by workspace id. */
  allWorkspaceSettings(): Record<string, Record<string, boolean | number | string>> {
    const rows = this.db.query("SELECT owner, key, value FROM settings WHERE scope = 'workspace'").all() as { owner: string; key: string; value: string }[];
    const out: Record<string, Record<string, boolean | number | string>> = {};
    for (const r of rows) (out[r.owner] ??= {})[r.key] = JSON.parse(r.value);
    return out;
  }

  /** `value: null` removes the setting (back to the next scope's). */
  setSetting(scope: string, owner: string, key: string, value: boolean | number | string | null): void {
    if (value === null) this.db.query("DELETE FROM settings WHERE scope = ? AND owner = ? AND key = ?").run(scope, owner, key);
    else this.db.query("INSERT INTO settings (scope, owner, key, value) VALUES (?, ?, ?, ?) ON CONFLICT (scope, owner, key) DO UPDATE SET value = excluded.value").run(scope, owner, key, JSON.stringify(value));
  }
}
