<script setup lang="ts">
import { CircleHelp, Ellipsis, History, FolderTree, Gauge, ListChecks, MessagesSquare, Settings, Users, type LucideIcon } from "@lucide/vue";
import AccountMenu from "./AccountMenu.vue";
import SessionPicker from "./SessionPicker.vue";
import StateBadge from "./StateBadge.vue";
import WorkspaceSelect from "./WorkspaceSelect.vue";
import { computed, ref } from "vue";
import { activityItems } from "@/extensions/host";
import { activate, activityHidden, hideItem, hiddenItems, isActive, moveItem, showItem, visibleItems } from "@/lib/activity";
import { openMenu } from "@/lib/contextmenu";
import { iconFor } from "@/lib/icons";
import { isShown, openView, sessionViews } from "@/lib/sessionviews";
import { cn } from "@/lib/utils";
import { useMaalem } from "@/stores/maalem";
import { useI18n } from "vue-i18n";

/** The narrow bar on the far left: one icon per view of the side panel (core ones, then extensions'), the app's own pages at the bottom. */
const store = useMaalem();
const { t } = useI18n();
const CORE_ICONS: Record<string, LucideIcon> = { explorer: FolderTree, tasks: ListChecks };
const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
const mod = isMac ? "⌘" : "Ctrl+";

const items = computed(() =>
  visibleItems.value.map((i, n) => {
    const ext = activityItems.value.find((x) => x.key === i.key);
    const badge = i.key === "tasks" ? store.pendingHandoffs.length : ext?.badge?.();
    return { ...i, icon: ext ? iconFor(ext.icon) : CORE_ICONS[i.key]!, badge: badge || undefined, pulse: false, shortcut: n < 9 ? `${mod}${n + 1}` : "" };
  }),
);

// the session at the top of the bar: its picker (a popover) and the views of the selected one
const picker = ref(false);
const current = computed(() => store.selected);
const onSession = computed(() => store.view.kind === "session");
const showPicker = () => (picker.value = !picker.value);

// The explorer is the session's files: it sits with the session's views at the top. The rest (tasks, extensions) follows.
// Transcript, then the files of that session, then its other views (Review, Aperçu…).
const viewsBefore = computed(() => sessionViews.value.filter((v) => v.panel === "transcript"));
const viewsAfter = computed(() => sessionViews.value.filter((v) => v.panel !== "transcript"));
const topItems = computed(() => items.value.filter((i) => i.key === "explorer"));
const restItems = computed(() => items.value.filter((i) => i.key !== "explorer"));
const wsPicker = ref(false);

const dragging = ref("");
const over = ref("");
const drop = (before: string) => {
  if (dragging.value && dragging.value !== before) moveItem(dragging.value, before);
  dragging.value = over.value = "";
};
function itemMenu(e: MouseEvent, key: string, label: string) {
  openMenu(e, [
    items.value.length > 1 && { label: t("activityBar.hide", { label }), action: () => hideItem(key) },
    ...hiddenItems.value.map((h) => ({ label: t("activityBar.show", { label: h.label }), action: () => showItem(h.key) })),
  ]);
}
const overflow = (e: MouseEvent) => openMenu(e, hiddenItems.value.map((h) => ({ label: t("activityBar.show", { label: h.label }), action: () => showItem(h.key) })));
const online = computed(() => store.users.filter((u) => u.online).length);
const initial = computed(() => (store.me?.name ?? "?").trim().charAt(0).toUpperCase());
const accountOpen = ref(false);
const pageBtn = (kind: string) => cn('relative grid size-10 place-items-center rounded-md text-muted-foreground transition-colors hover:text-foreground', store.view.kind === kind && 'text-foreground before:absolute before:inset-y-2 before:left-0 before:w-0.5 before:rounded before:bg-primary');
</script>

<template>
  <nav class="flex h-full w-12 shrink-0 flex-col items-center border-r bg-card/60 py-1" :aria-label="t('activityBar.label')">
    <div class="relative flex flex-col items-center gap-0.5 pb-1">
      <button type="button" :class="cn('grid size-8 place-items-center rounded-md border bg-background text-[11px] font-semibold uppercase text-muted-foreground hover:text-foreground', wsPicker && 'bg-accent text-foreground')" :title="store.workspace ? t('activityBar.workspaceNamed', { name: store.workspace.name }) : t('activityBar.workspace')" :aria-label="t('activityBar.workspace')" aria-haspopup="dialog" :aria-expanded="wsPicker" @click="wsPicker = !wsPicker">{{ (store.workspace?.name ?? "?").slice(0, 2) }}</button>
      <template v-if="wsPicker">
        <div class="fixed inset-0 z-30" @click="wsPicker = false" />
        <div class="fixed left-14 top-2 z-40 w-72 overflow-hidden rounded-lg border bg-popover shadow-xl" role="dialog" :aria-label="t('activityBar.workspace')"><WorkspaceSelect /></div>
      </template>
    </div>
    <div class="relative flex flex-col items-center gap-0.5 border-b pb-1">
      <button type="button" :class="cn('relative grid size-10 place-items-center rounded-md text-muted-foreground transition-colors hover:text-foreground', picker && 'bg-accent text-foreground')" :title="current ? t('activityBar.changeSession', { title: current.title }) : t('activityBar.pickSession')" :aria-label="current ? t('activityBar.sessionNamed', { title: current.title }) : t('activityBar.pickSession')" aria-haspopup="dialog" :aria-expanded="picker" @click="showPicker">
        <StateBadge v-if="current" :state="current.state" class="[&_svg]:size-5" />
        <MessagesSquare v-else class="size-5" />
        <span v-if="store.attention.length" :class="cn('absolute right-0.5 top-0.5 grid min-w-4 place-items-center rounded-full bg-primary px-1 text-[10px] font-medium leading-4 text-primary-foreground', store.pendingTotal > 0 && 'animate-pulse bg-amber-500 text-black')">{{ store.attention.length > 99 ? "99+" : store.attention.length }}</span>
      </button>
      <template v-if="current">
        <button
          v-for="v in viewsBefore"
          :key="v.key"
          type="button"
          :title="`${v.label} · ${current.title}`"
          :aria-label="v.label"
          :aria-pressed="onSession && isShown(v)"
          :class="cn('relative grid size-10 place-items-center rounded-md text-muted-foreground transition-colors hover:text-foreground', onSession && isShown(v) && 'text-foreground before:absolute before:inset-y-2 before:left-0 before:w-0.5 before:rounded before:bg-primary')"
          @click="openView(v)"
        >
          <component :is="v.icon" class="size-5" />
          <span v-if="v.panel === 'transcript' && current.state === 'waiting-approval'" class="absolute right-1.5 top-1.5 size-2 rounded-full bg-amber-400" />
        </button>
      </template>
      <button
        v-for="i in topItems"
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
      <template v-if="current">
        <button
          v-for="v in viewsAfter"
          :key="v.key"
          type="button"
          :title="`${v.label} · ${current.title}`"
          :aria-label="v.label"
          :aria-pressed="onSession && isShown(v)"
          :class="cn('relative grid size-10 place-items-center rounded-md text-muted-foreground transition-colors hover:text-foreground', onSession && isShown(v) && 'text-foreground before:absolute before:inset-y-2 before:left-0 before:w-0.5 before:rounded before:bg-primary')"
          @click="openView(v)"
        >
          <component :is="v.icon" class="size-5" />
          <span v-if="v.panel === 'transcript' && current.state === 'waiting-approval'" class="absolute right-1.5 top-1.5 size-2 rounded-full bg-amber-400" />
        </button>
      </template>
      <template v-if="picker">
        <div class="fixed inset-0 z-30" @click="picker = false" />
        <div class="fixed left-14 top-2 z-40 flex max-h-[calc(100dvh-1rem)] w-80 flex-col overflow-hidden rounded-lg border bg-popover shadow-xl" role="dialog" :aria-label="t('activityBar.sessions')">
          <SessionPicker class="min-h-0 flex-1" @picked="picker = false" />
        </div>
      </template>
    </div>
    <div class="flex flex-1 flex-col items-center gap-0.5 overflow-y-auto overflow-x-hidden pt-1">
      <button
        v-for="i in restItems"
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
      <button v-if="activityHidden.length && hiddenItems.length" type="button" class="grid size-10 place-items-center rounded-md text-muted-foreground hover:text-foreground" :title="t('activityBar.hiddenIcons')" @click="overflow"><Ellipsis class="size-5" /></button>
    </div>
    <div class="flex flex-col items-center gap-0.5 pt-1">
      <button type="button" :class="pageBtn('help')" :title="t('activityBar.help')" :aria-label="t('activityBar.help')" @click="store.view = { kind: 'help' }"><CircleHelp class="size-5" /></button>
      <button v-if="store.isAdmin" type="button" :class="pageBtn('history')" :title="t('activityBar.history')" :aria-label="t('activityBar.history')" @click="store.view = { kind: 'history' }"><History class="size-5" /></button>
      <button type="button" :class="pageBtn('usage')" :title="t('activityBar.usage')" :aria-label="t('activityBar.usage')" @click="store.showUsage()"><Gauge class="size-5" /></button>
      <button type="button" :class="pageBtn('team')" :title="t('activityBar.teamOnline', { count: online })" :aria-label="t('activityBar.team')" @click="store.showTeam()">
        <Users class="size-5" /><span class="absolute bottom-1.5 right-1.5 size-2 rounded-full bg-emerald-500 ring-2 ring-card" v-if="online" />
      </button>
      <button type="button" :class="pageBtn('settings')" :title="t('activityBar.settingsShortcut', { mod })" :aria-label="t('activityBar.settings')" @click="store.showSettings()"><Settings class="size-5" /></button>
      <button v-if="store.me" type="button" class="mt-1 grid size-7 place-items-center rounded-full bg-accent text-xs font-semibold hover:ring-2 hover:ring-ring/40" :title="t('activityBar.signedIn', { name: store.me.name })" :aria-label="t('activityBar.account')" @click="accountOpen = !accountOpen">{{ initial }}</button>
      <template v-if="accountOpen">
        <div class="fixed inset-0 z-30" @click="accountOpen = false" />
        <div class="fixed bottom-2 left-14 z-40 max-h-[calc(100dvh-1rem)] w-80 overflow-y-auto rounded-lg border bg-popover shadow-xl" role="dialog" :aria-label="t('activityBar.account')"><AccountMenu @close="accountOpen = false" /></div>
      </template>
      <span :class="cn('mb-1 mt-1 size-1.5 rounded-full', store.connected ? 'bg-emerald-500' : 'bg-red-500')" :title="store.connected ? t('activityBar.connectedToDaemon') : t('activityBar.offline')" />
    </div>
  </nav>
</template>
