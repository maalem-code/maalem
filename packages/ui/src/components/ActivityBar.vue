<script setup lang="ts">
import { Ellipsis, FolderTree, Gauge, ListChecks, MessagesSquare, Settings, Users, type LucideIcon } from "@lucide/vue";
import { computed, ref } from "vue";
import { activityItems } from "@/extensions/host";
import { activate, activityHidden, hideItem, hiddenItems, isActive, moveItem, showItem, visibleItems } from "@/lib/activity";
import { openMenu } from "@/lib/contextmenu";
import { iconFor } from "@/lib/icons";
import { cn } from "@/lib/utils";
import { useMaalem } from "@/stores/maalem";

/** The narrow bar on the far left: one icon per view of the side panel (core ones, then extensions'), the app's own pages at the bottom. */
const store = useMaalem();
const CORE_ICONS: Record<string, LucideIcon> = { sessions: MessagesSquare, explorer: FolderTree, tasks: ListChecks };
const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
const mod = isMac ? "⌘" : "Ctrl+";

const items = computed(() =>
  visibleItems.value.map((i, n) => {
    const ext = activityItems.value.find((x) => x.key === i.key);
    const badge = i.key === "sessions" ? store.attention.length : i.key === "tasks" ? store.pendingHandoffs.length : ext?.badge?.();
    return { ...i, icon: ext ? iconFor(ext.icon) : CORE_ICONS[i.key]!, badge: badge || undefined, pulse: i.key === "sessions" && store.pendingTotal > 0, shortcut: n < 9 ? `${mod}${n + 1}` : "" };
  }),
);

const dragging = ref("");
const over = ref("");
const drop = (before: string) => {
  if (dragging.value && dragging.value !== before) moveItem(dragging.value, before);
  dragging.value = over.value = "";
};
function itemMenu(e: MouseEvent, key: string, label: string) {
  openMenu(e, [
    items.value.length > 1 && { label: `Masquer « ${label} »`, action: () => hideItem(key) },
    ...hiddenItems.value.map((h) => ({ label: `Afficher « ${h.label} »`, action: () => showItem(h.key) })),
  ]);
}
const overflow = (e: MouseEvent) => openMenu(e, hiddenItems.value.map((h) => ({ label: `Afficher « ${h.label} »`, action: () => showItem(h.key) })));
const online = computed(() => store.users.filter((u) => u.online).length);
const initial = computed(() => (store.me?.name ?? "?").trim().charAt(0).toUpperCase());
const accountMenu = (e: MouseEvent) => openMenu(e, [{ label: `Connecté : ${store.me?.name ?? ""}`, disabled: true, action: () => {} }, { separator: true }, { label: "Se déconnecter", action: () => store.logout() }]);
const pageBtn = (kind: string) => cn('relative grid size-10 place-items-center rounded-md text-muted-foreground transition-colors hover:text-foreground', store.view.kind === kind && 'text-foreground before:absolute before:inset-y-2 before:left-0 before:w-0.5 before:rounded before:bg-primary');
</script>

<template>
  <nav class="flex h-full w-12 shrink-0 flex-col items-center border-r bg-card/60 py-1" aria-label="Barre d'activité">
    <div class="flex flex-1 flex-col items-center gap-0.5 overflow-y-auto overflow-x-hidden">
      <button
        v-for="i in items"
        :key="i.key"
        type="button"
        draggable="true"
        :title="i.shortcut ? `${i.label} (${i.shortcut})` : i.label"
        :aria-label="i.label"
        :aria-pressed="isActive(i.key)"
        :class="cn('relative grid size-10 place-items-center rounded-md text-muted-foreground transition-colors hover:text-foreground', isActive(i.key) && 'text-foreground before:absolute before:inset-y-2 before:left-0 before:w-0.5 before:rounded before:bg-primary', over === i.key && 'bg-accent')"
        @click="activate(i.key)"
        @contextmenu="itemMenu($event, i.key, i.label)"
        @dragstart="dragging = i.key"
        @dragover.prevent="over = i.key"
        @dragleave="over = ''"
        @drop.prevent="drop(i.key)"
        @dragend="dragging = over = ''"
      >
        <component :is="i.icon" class="size-5" />
        <span v-if="i.badge" :class="cn('absolute right-0.5 top-0.5 grid min-w-4 place-items-center rounded-full bg-primary px-1 text-[10px] font-medium leading-4 text-primary-foreground', i.pulse && 'animate-pulse bg-amber-500 text-black')">{{ i.badge > 99 ? "99+" : i.badge }}</span>
      </button>
      <button v-if="activityHidden.length && hiddenItems.length" type="button" class="grid size-10 place-items-center rounded-md text-muted-foreground hover:text-foreground" title="Icônes masquées" @click="overflow"><Ellipsis class="size-5" /></button>
    </div>
    <div class="flex flex-col items-center gap-0.5 pt-1">
      <button type="button" :class="pageBtn('usage')" title="Usage et coûts" aria-label="Usage et coûts" @click="store.showUsage()"><Gauge class="size-5" /></button>
      <button type="button" :class="pageBtn('team')" :title="`Équipe (${online} en ligne)`" aria-label="Équipe" @click="store.showTeam()">
        <Users class="size-5" /><span class="absolute bottom-1.5 right-1.5 size-2 rounded-full bg-emerald-500 ring-2 ring-card" v-if="online" />
      </button>
      <button type="button" :class="pageBtn('settings')" :title="`Paramètres (${mod},)`" aria-label="Paramètres" @click="store.showSettings()"><Settings class="size-5" /></button>
      <button v-if="store.me" type="button" class="mt-1 grid size-7 place-items-center rounded-full bg-accent text-xs font-semibold hover:ring-2 hover:ring-ring/40" :title="`Connecté : ${store.me.name}`" aria-label="Compte" @click="accountMenu">{{ initial }}</button>
      <span :class="cn('mb-1 mt-1 size-1.5 rounded-full', store.connected ? 'bg-emerald-500' : 'bg-red-500')" :title="store.connected ? 'Connecté au démon' : 'Hors ligne'" />
    </div>
  </nav>
</template>
