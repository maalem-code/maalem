<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { closeMenu, menu } from "@/lib/contextmenu";
import { cn } from "@/lib/utils";

const el = ref<HTMLElement>();
const pos = ref({ x: 0, y: 0 });
const active = ref(-1);
const items = () => menu.value?.items ?? [];
const enabled = () => items().flatMap((it, i) => (!("separator" in it) && !it.disabled ? [i] : []));

watch(menu, async (m) => {
  if (!m) return;
  active.value = -1;
  pos.value = { x: m.x, y: m.y };
  await nextTick();
  // keep it inside the window
  const r = el.value?.getBoundingClientRect();
  if (r) pos.value = { x: Math.max(4, Math.min(m.x, innerWidth - r.width - 4)), y: Math.max(4, Math.min(m.y, innerHeight - r.height - 4)) };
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
  } else if (e.key === "Enter" && active.value >= 0) run(active.value);
  else return;
  e.preventDefault();
}
const away = (e: Event) => menu.value && !el.value?.contains(e.target as Node) && closeMenu();
onMounted(() => {
  addEventListener("keydown", key, true);
  addEventListener("mousedown", away, true);
  addEventListener("contextmenu", away, true); // a right click elsewhere closes it (and may open another)
  addEventListener("blur", closeMenu);
  addEventListener("resize", closeMenu);
  addEventListener("scroll", closeMenu, true);
});
onBeforeUnmount(() => {
  removeEventListener("keydown", key, true);
  removeEventListener("mousedown", away, true);
  removeEventListener("contextmenu", away, true);
  removeEventListener("blur", closeMenu);
  removeEventListener("resize", closeMenu);
  removeEventListener("scroll", closeMenu, true);
});
</script>

<template>
  <Teleport to="body">
    <div v-if="menu" ref="el" role="menu" class="fixed z-50 min-w-48 max-w-80 rounded-lg border bg-popover p-1 text-[0.8125rem] text-popover-foreground shadow-xl" :style="{ left: `${pos.x}px`, top: `${pos.y}px` }" @contextmenu.prevent>
      <template v-for="(it, i) in menu.items" :key="i">
        <div v-if="'separator' in it" class="my-1 h-px bg-border" role="separator" />
        <button
          v-else
          type="button"
          role="menuitem"
          :disabled="it.disabled"
          :class="cn('flex w-full items-center gap-2 rounded px-2 py-1 text-left disabled:cursor-default disabled:opacity-40', active === i ? 'bg-accent' : 'hover:bg-accent', it.danger && 'text-red-400')"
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
