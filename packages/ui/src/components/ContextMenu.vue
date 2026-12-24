<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { t } from "@/i18n";
import { closeMenu, menu, movesMenu } from "@/lib/contextmenu";
import { cn } from "@/lib/utils";

const el = ref<HTMLElement>();
const pos = ref({ x: 0, y: 0 });
const active = ref(-1);
/** Past this many choices a field narrows them down, and no more than `MOST` are drawn. */
const LONG = 15;
const MOST = 200;
const query = ref("");
const long = computed(() => (menu.value?.items.length ?? 0) > LONG);
const shown = computed(() => {
  const all = menu.value?.items ?? [];
  const q = query.value.trim().toLowerCase();
  return (q ? all.filter((i) => !("separator" in i) && i.label.toLowerCase().includes(q)) : all).slice(0, MOST);
});
const items = () => shown.value;
const enabled = () => items().flatMap((it, i) => (!("separator" in it) && !it.disabled ? [i] : []));

/** Under its button or where the click was, inside the window. */
function place() {
  const r = el.value?.getBoundingClientRect();
  if (menu.value && r) pos.value = { x: Math.max(4, Math.min(menu.value.x, innerWidth - r.width - 4)), y: Math.max(4, Math.min(menu.value.y, innerHeight - r.height - 4)) };
}
watch(menu, async (m) => {
  if (!m) return;
  active.value = -1;
  query.value = "";
  pos.value = { x: m.x, y: m.y };
  await nextTick();
  if (long.value) el.value?.querySelector("input")?.focus();
  place();
});
function run(i: number) {
  const it = items()[i];
  if (!it || "separator" in it || it.disabled) return;
  closeMenu();
  it.action();
}
function key(e: KeyboardEvent) {
  if (!menu.value) return;
  const ok = enabled();
  if (e.key === "Escape") closeMenu();
  else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    const at = ok.indexOf(active.value);
    active.value = ok[(at + (e.key === "ArrowDown" ? 1 : -1) + ok.length) % ok.length] ?? -1;
    void nextTick(() => el.value?.querySelectorAll('[role="menuitem"], [role="separator"]')[active.value]?.scrollIntoView({ block: "nearest" }));
  } else if (e.key === "Enter" && active.value >= 0) run(active.value);
  else return;
  e.preventDefault();
  e.stopPropagation(); // Escape closes the menu, not what it opened from
}
const away = (e: Event) => {
  const at = e.target as Node;
  if (!menu.value || el.value?.contains(at)) return; // its own scrolling included
  if (e.type === "mousedown" && menu.value.anchor?.contains(at)) return; // the click that follows closes it
  if (e.type === "scroll" && !movesMenu(at)) return;
  closeMenu();
};
// the keyboard of a phone makes the window smaller: not a reason to close the field it is for
const resized = () => (el.value?.contains(document.activeElement) ? place() : closeMenu());
onMounted(() => {
  addEventListener("keydown", key, true);
  addEventListener("mousedown", away, true);
  addEventListener("contextmenu", away, true); // a right click elsewhere closes it (and may open another)
  addEventListener("blur", closeMenu);
  addEventListener("resize", resized);
  addEventListener("scroll", away, true);
});
onBeforeUnmount(() => {
  removeEventListener("keydown", key, true);
  removeEventListener("mousedown", away, true);
  removeEventListener("contextmenu", away, true);
  removeEventListener("blur", closeMenu);
  removeEventListener("resize", resized);
  removeEventListener("scroll", away, true);
});
</script>

<template>
  <Teleport to="body">
    <!-- a click in it is not a click outside of the popover that opened it -->
    <div v-if="menu" ref="el" role="menu" class="fixed z-50 max-h-[60vh] min-w-40 max-w-96 overflow-y-auto rounded-lg border bg-popover p-1 text-[0.8125rem] text-popover-foreground shadow-xl" :style="{ left: `${pos.x}px`, top: `${pos.y}px`, minWidth: menu.anchor ? `${menu.anchor.offsetWidth}px` : undefined }" @contextmenu.prevent @mousedown.stop>
      <input v-if="long" v-model="query" class="sticky top-0 z-10 mb-1 h-7 w-full rounded border bg-popover px-2 text-xs outline-none" :placeholder="t('contextMenu.filter')" :aria-label="t('contextMenu.filter')" @input="active = enabled()[0] ?? -1" />
      <template v-for="(it, i) in shown" :key="i">
        <div v-if="'separator' in it" class="my-1 h-px bg-border" role="separator" />
        <button
          v-else
          type="button"
          role="menuitem"
          :disabled="it.disabled"
          :class="cn('flex w-full items-center gap-2 rounded px-2 py-1 text-left max-md:min-h-10 max-md:text-sm disabled:cursor-default disabled:opacity-40', active === i ? 'bg-accent' : 'hover:bg-accent', it.danger && 'text-red-400')"
          @mouseenter="active = i"
          @click="run(i)"
        >
          <component :is="it.icon" v-if="it.icon" class="size-3.5 shrink-0 text-muted-foreground" />
          <span v-else class="size-3.5 shrink-0" />
          <span class="min-w-0 flex-1 truncate">{{ it.label }}</span>
          <span v-if="it.hint" class="shrink-0 text-[0.6875rem] text-muted-foreground">{{ it.hint }}</span>
        </button>
      </template>
    </div>
  </Teleport>
</template>
