import type { ExtensionSummary } from "@maalem/protocol";
import type { UiApi, UiExtension } from "@maalem/ext-api";
import * as Vue from "vue";
import { toast } from "vue-sonner";
import { BUILTIN_UI } from "./builtin";

/**
 * The UI half of the extension system. The daemon says which extensions are loaded; for each one that has a UI
 * half (bundled with the app, or a module the daemon serves for an external extension) we call `activate`
 * once. Contributions are kept with the id of their extension and only shown while that extension is loaded.
 */

export interface PreviewTab {
  ext: string;
  id: string;
  label: string;
  component: Vue.Component;
  order: number;
  api: UiApi;
}

export interface ActivityItem {
  ext: string;
  id: string;
  key: string; // `ext:<extension>:<id>`
  label: string;
  icon?: string;
  order: number;
  panel?: Vue.Component;
  view?: Vue.Component;
  badge?: () => number | undefined;
  api: UiApi;
}

const contributed = Vue.ref<PreviewTab[]>([]);
const contributedActivity = Vue.ref<ActivityItem[]>([]);
const loadedIds = Vue.ref<Set<string>>(new Set());
const handlers = new Map<string, Set<(data: unknown) => void>>();
const activated = new Set<string>();
let io: { send(ext: string, type: string, data?: unknown): void; selectedSessionId(): string | null; workspaceRepos(): { id: string; name: string }[]; showView(key: string): void; setting(key: string): boolean | number | string | undefined } = { send() {}, selectedSessionId: () => null, workspaceRepos: () => [], showView() {}, setting: () => undefined };

/** Preview tabs of the extensions that are loaded right now. */
export const previewTabs = Vue.computed(() => contributed.value.filter((t) => loadedIds.value.has(t.ext)).sort((a, b) => a.order - b.order || a.label.localeCompare(b.label)));

/** Activity bar items of the extensions that are loaded right now. */
export const activityItems = Vue.computed(() => contributedActivity.value.filter((t) => loadedIds.value.has(t.ext)).sort((a, b) => a.order - b.order || a.label.localeCompare(b.label)));

export function connect(opts: typeof io) {
  io = opts;
}

/** An `ext` message from the daemon. */
export function dispatch(ext: string, type: string, data: unknown) {
  for (const h of handlers.get(`${ext}:${type}`) ?? []) h(data);
}

function apiFor(ext: string): UiApi {
  return {
    extensionId: ext,
    vue: Vue,
    selectedSessionId: () => io.selectedSessionId(),
    workspaceRepos: () => io.workspaceRepos(),
    setting: (key) => io.setting(key) as never,
    previewTab: (t) => {
      contributed.value = [...contributed.value.filter((x) => !(x.ext === ext && x.id === t.id)), { ext, id: t.id, label: t.label, component: Vue.markRaw(t.component as Vue.Component), order: t.order ?? 100, api: apiFor(ext) }];
    },
    activityItem: (t) => {
      const item: ActivityItem = { ext, id: t.id, key: `ext:${ext}:${t.id}`, label: t.label, ...(t.icon ? { icon: t.icon } : {}), order: t.order ?? 100, ...(t.panel ? { panel: Vue.markRaw(t.panel as Vue.Component) } : {}), ...(t.view ? { view: Vue.markRaw(t.view as Vue.Component) } : {}), ...(t.badge ? { badge: t.badge } : {}), api: apiFor(ext) };
      contributedActivity.value = [...contributedActivity.value.filter((x) => !(x.ext === ext && x.id === t.id)), item];
    },
    openView: (id) => {
      const item = contributedActivity.value.find((x) => x.ext === ext && x.view && (!id || x.id === id));
      if (item) io.showView(item.key);
    },
    send: (type, data) => io.send(ext, type, data),
    on: (type, handler) => {
      const key = `${ext}:${type}`;
      const set = handlers.get(key) ?? new Set();
      set.add(handler);
      handlers.set(key, set);
      return () => set.delete(handler);
    },
    toast: { success: (m) => void toast.success(m), error: (m) => void toast.error(m) },
  };
}

/** Called with the daemon's list of loaded extensions (on connection, and whenever it changes). */
export async function sync(list: ExtensionSummary[]) {
  const ok = list.filter((e) => !e.error);
  loadedIds.value = new Set(ok.map((e) => e.id));
  for (const e of ok) {
    if (activated.has(e.id)) continue;
    try {
      let ext: UiExtension | undefined;
      if (e.builtin) ext = BUILTIN_UI[e.id];
      else if (e.ui) ext = ((await import(/* @vite-ignore */ e.ui)) as { default?: UiExtension }).default;
      activated.add(e.id);
      if (!ext) continue; // a daemon-only extension
      if (ext.id !== e.id) throw new Error("the UI module's id does not match its extension");
      ext.activate(apiFor(e.id));
    } catch (err) {
      console.error(`extension ${e.id}: UI half failed to load`, err);
      toast.error(`Extension ${e.name} : ${err instanceof Error ? err.message : err}`);
    }
  }
}
