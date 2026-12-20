import { resolveSetting, type SettingDef, type SettingScope, type SettingValue, type SettingValues, type ClientMessage, type WorkspaceInfo } from "@maalem/protocol";
import { ref, type ComputedRef } from "vue";

/** The settings registry and what is set at each scope (see `@maalem/protocol` settings.ts). */
export function createSettings(d: { send: (m: ClientMessage) => void; workspace: ComputedRef<WorkspaceInfo | undefined> }) {
  const { send, workspace } = d;
  const settingSchema = ref<SettingDef[]>([]);
  const settingsApp = ref<SettingValues>({});
  const settingsUser = ref<SettingValues>({});
  const settingsWs = ref<Record<string, SettingValues>>({});
  /** The value in force for the current user and workspace; undefined for an unknown key. */
  function setting<T extends SettingValue>(key: string): T | undefined {
    const def = settingSchema.value.find((d) => d.key === key);
    if (!def) return undefined;
    return resolveSetting(def, { application: settingsApp.value, user: settingsUser.value, workspace: workspace.value ? settingsWs.value[workspace.value.id] : undefined }).value as T;
  }
  /** `value: null` resets. */
  const setSetting = (scope: SettingScope, key: string, value: SettingValue | null) =>
    send({ t: "setting_set", scope, key, value, ...(scope === "workspace" && workspace.value ? { workspaceId: workspace.value.id } : {}) });
  return { settingSchema, settingsApp, settingsUser, settingsWs, setting, setSetting };
}
