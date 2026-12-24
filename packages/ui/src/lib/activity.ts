import { computed, ref, watch } from "vue";
import { activityItems } from "@/extensions/host";
import { t } from "@/i18n";
import { panelFits, sidebarOpen } from "@/lib/layout";
import { isMobile } from "@/lib/mobile";
import { useMaalem } from "@/stores/maalem";

/** What the side panel shows. The core ones are fixed; an extension's is `ext:<extension>:<id>`. */
export type CorePanel = "sessions" | "explorer" | "tasks";
// On a desktop the sessions are a part of the "explorer" panel, with the repositories and the files; "sessions" is the page of a phone.
const storedPanel = localStorage.getItem("maalem.activity.panel") || "explorer";
export const activePanel = ref<string>(storedPanel === "sessions" && !isMobile.value ? "explorer" : storedPanel);
watch(activePanel, (v) => localStorage.setItem("maalem.activity.panel", v));

const read = <T>(key: string, fallback: T): T => {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "") as T;
  } catch {
    return fallback;
  }
};
/** The reader's own order and hidden icons, remembered. Ids not listed keep their natural place after the listed ones. */
export const activityOrder = ref<string[]>(read("maalem.activity.order", []));
export const activityHidden = ref<string[]>(read("maalem.activity.hidden", []));
watch(activityOrder, (v) => localStorage.setItem("maalem.activity.order", JSON.stringify(v)), { deep: true });
watch(activityHidden, (v) => localStorage.setItem("maalem.activity.hidden", JSON.stringify(v)), { deep: true });

/** `label` is read when needed so that it follows the language. */
export const CORE_ITEMS: { key: CorePanel; readonly label: string }[] = [
  { key: "sessions", get label() { return t("activity.sessions"); } },
  { key: "explorer", get label() { return t("activity.explorer"); } },
  { key: "tasks", get label() { return t("activity.tasks"); } },
];

/** Every icon of the top group, in the order the reader chose (core ones first by default, then the extensions'). */
export const allItems = computed(() => {
  const natural = [...CORE_ITEMS.filter((c) => c.key !== "sessions").map((c) => ({ key: c.key as string, label: c.label, ext: false })), ...activityItems.value.map((i) => ({ key: i.key, label: i.label, ext: true }))];
  const rank = (k: string) => {
    const at = activityOrder.value.indexOf(k);
    return at === -1 ? 1000 + natural.findIndex((n) => n.key === k) : at;
  };
  return [...natural].sort((a, b) => rank(a.key) - rank(b.key));
});
export const visibleItems = computed(() => allItems.value.filter((i) => i.key === "explorer" || !activityHidden.value.includes(i.key))); // the sessions cannot be hidden
export const hiddenItems = computed(() => allItems.value.filter((i) => i.key !== "explorer" && activityHidden.value.includes(i.key)));

export function hideItem(key: string) {
  if (visibleItems.value.length <= 1) return; // keep at least one
  activityHidden.value = [...activityHidden.value, key];
}
export const showItem = (key: string) => (activityHidden.value = activityHidden.value.filter((k) => k !== key));
/** Move `key` to the place of `before` (or the end). */
export function moveItem(key: string, before?: string) {
  const keys = allItems.value.map((i) => i.key).filter((k) => k !== key);
  const at = before ? keys.indexOf(before) : -1;
  keys.splice(at === -1 ? keys.length : at, 0, key);
  activityOrder.value = keys;
}

/** Click (or shortcut) on an icon of the top group. Showing the same panel again folds the side panel, as in VS Code. */
export function activate(key: string) {
  const store = useMaalem();
  const item = activityItems.value.find((i) => i.key === key);
  if (item && !item.panel) {
    if (item.view) store.view = { kind: "ext", key };
    return;
  }
  const away = !panelFits(store.view.kind);
  if (away) store.view = { kind: "session" };
  if (activePanel.value === key && sidebarOpen.value && !away) {
    sidebarOpen.value = false;
    return;
  }
  activePanel.value = key;
  sidebarOpen.value = true;
  if (item?.view && !item.panel) store.view = { kind: "ext", key };
}
export const isActive = (key: string) => {
  const store = useMaalem();
  const item = activityItems.value.find((i) => i.key === key);
  if (item && !item.panel) return store.view.kind === "ext" && store.view.key === key;
  return activePanel.value === key && sidebarOpen.value && panelFits(store.view.kind);
};
