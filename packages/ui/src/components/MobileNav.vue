<script setup lang="ts">
import { CircleHelp, Ellipsis, History, Laptop, FolderTree, Gauge, ListChecks, LogOut, MessagesSquare, Settings, Users, X, type LucideIcon } from "@lucide/vue";
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { activityItems } from "@/extensions/host";
import { activePanel } from "@/lib/activity";
import { iconFor } from "@/lib/icons";
import { mobileDetail, mobileMore } from "@/lib/mobile";
import { cn } from "@/lib/utils";
import { useMaalem } from "@/stores/maalem";

/** The bottom bar of the phone layout: the three core lists, and a sheet for the rest (extensions, usage, team, settings). */
const store = useMaalem();
const { t } = useI18n();
const CORE: { key: string; label: string; icon: LucideIcon }[] = [
  { key: "sessions", label: "nav.sessions", icon: MessagesSquare },
  { key: "explorer", label: "nav.files", icon: FolderTree },
  { key: "tasks", label: "nav.tasks", icon: ListChecks },
];
const badge = (key: string) => (key === "sessions" ? store.attention.length : key === "tasks" ? store.pendingHandoffs.length : 0);
const onList = computed(() => store.view.kind === "session" && !mobileDetail.value);

function go(key: string) {
  mobileMore.value = false;
  activePanel.value = key;
  mobileDetail.value = false;
  store.view = { kind: "session" };
}
function goExt(key: string) {
  mobileMore.value = false;
  const item = activityItems.value.find((i) => i.key === key);
  if (!item) return;
  if (item.panel) return go(key);
  mobileDetail.value = false;
  store.view = { kind: "ext", key };
}
function page(fn: () => void) {
  mobileMore.value = false;
  mobileDetail.value = false;
  fn();
}
const online = computed(() => store.users.filter((u) => u.online).length);
</script>

<template>
  <nav class="flex shrink-0 items-stretch border-t bg-card/90 pb-[env(safe-area-inset-bottom)]"   :aria-label="t('nav.label')">
    <button
      v-for="c in CORE"
      :key="c.key"
      type="button"
      :class="cn('relative flex min-h-12 flex-1 flex-col items-center justify-center gap-0.5 text-[11px] text-muted-foreground', onList && activePanel === c.key && 'text-foreground')"
      :aria-current="onList && activePanel === c.key ? 'page' : undefined"
      @click="go(c.key)"
    >
      <component :is="c.icon" class="size-5" />{{ t(c.label) }}
      <span v-if="badge(c.key)" :class="cn('absolute right-[28%] top-1 grid min-w-4 place-items-center rounded-full px-1 text-[10px] font-medium leading-4', store.pendingTotal > 0 && c.key === 'sessions' ? 'bg-amber-500 text-black' : 'bg-primary text-primary-foreground')">{{ badge(c.key) }}</span>
    </button>
    <button type="button" class="flex min-h-12 flex-1 flex-col items-center justify-center gap-0.5 text-[11px] text-muted-foreground" :aria-label="t('nav.more')" @click="mobileMore = true"><Ellipsis class="size-5" />{{ t("nav.more") }}</button>
  </nav>

  <div v-if="mobileMore" class="fixed inset-0 z-50 flex flex-col justify-end bg-black/50" @click.self="mobileMore = false">
    <div class="max-h-[80%] overflow-y-auto rounded-t-2xl border-t bg-background pb-[env(safe-area-inset-bottom)]" role="dialog" :aria-label="t('nav.more')">
      <div class="flex items-center justify-between px-4 pb-1 pt-3">
        <span class="text-sm font-medium">{{ store.me?.name }}</span>
        <button type="button" class="rounded p-2 text-muted-foreground" :aria-label="t('common.close')" @click="mobileMore = false"><X class="size-5" /></button>
      </div>
      <div class="flex flex-col px-2 pb-3">
        <button v-for="i in activityItems" :key="i.key" type="button" class="flex min-h-12 items-center gap-3 rounded-lg px-3 text-left text-sm active:bg-accent" @click="goExt(i.key)"><component :is="iconFor(i.icon)" class="size-5 text-muted-foreground" />{{ i.label }}</button>
        <button type="button" class="flex min-h-12 items-center gap-3 rounded-lg px-3 text-left text-sm active:bg-accent" @click="page(() => (store.view = { kind: 'help' }))"><CircleHelp class="size-5 text-muted-foreground" />{{ t("nav.help") }}</button>
        <button v-if="store.isAdmin" type="button" class="flex min-h-12 items-center gap-3 rounded-lg px-3 text-left text-sm active:bg-accent" @click="page(() => (store.view = { kind: 'history' }))"><History class="size-5 text-muted-foreground" />{{ t("nav.claudeSessions") }}</button>
        <button type="button" class="flex min-h-12 items-center gap-3 rounded-lg px-3 text-left text-sm active:bg-accent" @click="page(() => store.showUsage())"><Gauge class="size-5 text-muted-foreground" />{{ t("nav.usage") }}</button>
        <button type="button" class="flex min-h-12 items-center gap-3 rounded-lg px-3 text-left text-sm active:bg-accent" @click="page(() => store.showTeam())"><Users class="size-5 text-muted-foreground" />{{ t("nav.team") }}<span v-if="online" class="ml-auto text-xs text-muted-foreground">{{ t("nav.teamOnline", { count: online }) }}</span></button>
        <button type="button" class="flex min-h-12 items-center gap-3 rounded-lg px-3 text-left text-sm active:bg-accent" @click="page(() => store.showSettings())"><Settings class="size-5 text-muted-foreground" />{{ t("nav.settings") }}</button>
        <button v-if="store.relay" type="button" class="flex min-h-12 items-center gap-3 rounded-lg px-3 text-left text-sm active:bg-accent" @click="store.leaveDaemon()"><Laptop class="size-5 text-muted-foreground" />{{ t("relay.back") }}</button>
        <button type="button" class="flex min-h-12 items-center gap-3 rounded-lg px-3 text-left text-sm active:bg-accent" @click="store.logout()"><LogOut class="size-5 text-muted-foreground" />{{ t("nav.logout") }}</button>
      </div>
    </div>
  </div>
</template>
