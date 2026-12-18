import type { Component } from "vue";
import { ref } from "vue";
import { toast } from "vue-sonner";
import { t } from "@/i18n";

export type MenuItem =
  | { label: string; action: () => void; icon?: Component; danger?: boolean; disabled?: boolean; hint?: string }
  | { separator: true };

/** The one menu that is open, if any (see ContextMenu.vue). */
export const menu = ref<{ x: number; y: number; items: MenuItem[] } | null>(null);

/** Show `items` where the right click happened; replaces the browser's own menu. */
export function openMenu(e: MouseEvent, items: (MenuItem | false | null | undefined)[]) {
  const list = items.filter((i): i is MenuItem => !!i);
  // no leading, trailing or doubled separators, whatever the conditions removed
  const clean = list.filter((i, k) => !("separator" in i) || (k > 0 && k < list.length - 1 && !("separator" in list[k - 1]!)));
  if (!clean.length) return;
  e.preventDefault();
  e.stopPropagation();
  menu.value = { x: e.clientX, y: e.clientY, items: clean };
}
export const closeMenu = () => (menu.value = null);

export async function copyText(text: string, what?: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(what ?? t("contextMenu.copied"));
  } catch {
    toast.error(t("contextMenu.copyFailed"));
  }
}
