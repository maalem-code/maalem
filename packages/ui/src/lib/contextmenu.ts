import type { Component } from "vue";
import { shallowRef } from "vue";
import { toast } from "vue-sonner";
import { t } from "@/i18n";

export type MenuItem =
  | { label: string; action: () => void; icon?: Component; danger?: boolean; disabled?: boolean; hint?: string }
  | { separator: true };

/** The one menu that is open, if any (see ContextMenu.vue). */
export const menu = shallowRef<{ x: number; y: number; items: MenuItem[]; /** The button it opened under: at least as wide, and a second click on it closes. */ anchor?: HTMLElement; /** What was clicked: the menu closes when it scrolls away. */ from?: Node } | null>(null);

/** Show `items` where the right click happened; replaces the browser's own menu. */
export function openMenu(e: MouseEvent, items: (MenuItem | false | null | undefined)[]) {
  const list = items.filter((i): i is MenuItem => !!i);
  // no leading, trailing or doubled separators, whatever the conditions removed
  const clean = list.filter((i, k) => !("separator" in i) || (k > 0 && k < list.length - 1 && !("separator" in list[k - 1]!)));
  if (!clean.length) return;
  e.preventDefault();
  e.stopPropagation();
  menu.value = { x: e.clientX, y: e.clientY, items: clean, from: (e.currentTarget ?? e.target) as Node };
}
/** The same menu under the button that opens it, aligned with its left edge. */
export function openMenuUnder(e: MouseEvent, items: Parameters<typeof openMenu>[1]) {
  const anchor = e.currentTarget as HTMLElement;
  if (menu.value?.anchor === anchor) return void closeMenu();
  const r = anchor.getBoundingClientRect();
  openMenu(e, items);
  if (menu.value) menu.value = { ...menu.value, x: r.left, y: r.bottom + 4, anchor };
}
/** Does a scroll of `scrolled` move what the open menu belongs to? An agent writing scrolls the transcript: the menus elsewhere stay. */
export const movesMenu = (scrolled: Node) => !menu.value?.from || scrolled.contains(menu.value.from);
export const closeMenu = () => (menu.value = null);

export async function copyText(text: string, what?: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(what ?? t("contextMenu.copied"));
  } catch {
    toast.error(t("contextMenu.copyFailed"));
  }
}
