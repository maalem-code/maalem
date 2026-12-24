<script setup lang="ts">
import { ChevronLeft, Ellipsis, FolderTree } from "@lucide/vue";
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import RenameField from "./RenameField.vue";
import SessionMessages from "./SessionMessages.vue";
import StateBadge from "./StateBadge.vue";
import TabContent from "./TabContent.vue";
import { openMenu } from "@/lib/contextmenu";
import { groups } from "@/lib/editorlayout";
import { fileIcon } from "@/lib/fileicon";
import { activePanel } from "@/lib/activity";
import { mobileDetail } from "@/lib/mobile";
import { hiddenPreviewCount, showAllPreviews } from "@/lib/preview";
import { isShown, openView, sessionViews } from "@/lib/sessionviews";
import { cn } from "@/lib/utils";
import { useEditor } from "@/stores/editor";
import { useMaalem } from "@/stores/maalem";

/**
 * One session full screen on a phone: a header with a back arrow, then the same views as the desktop's left bar, as chips, one at a
 * time: Transcript, Fichiers (the session's explorer, which is a list page here), Review, the Aperçu sub-views (Services, Web, API, …), then the open files.
 */
const store = useMaalem();
const { t } = useI18n();
const editor = useEditor();
const all = computed(() => groups(editor.state.root).flatMap((g) => g.tabs.map((t) => ({ group: g.id, tab: t, active: g.id === editor.state.focused && g.active === t.id }))));
const current = computed(() => all.value.find((x) => x.active) ?? all.value[0]);
const files = computed(() => all.value.flatMap((x) => (x.tab.kind === "file" ? [{ id: x.tab.id, group: x.group, active: x.active, path: x.tab.path }] : [])));
const fileName = (p: string) => p.split("/").pop() ?? p;
const viewsBefore = computed(() => sessionViews.value.filter((v) => v.panel === "transcript"));
const viewsAfter = computed(() => sessionViews.value.filter((v) => v.panel !== "transcript"));
const showing = (v: (typeof sessionViews.value)[number]) => current.value?.tab.kind === "panel" && isShown(v);
function openFiles() {
  activePanel.value = "explorer";
  mobileDetail.value = false;
}
const chip = (on: boolean) => cn("flex min-h-9 shrink-0 items-center gap-1.5 rounded-full px-3 text-xs", on ? "bg-accent text-foreground" : "text-muted-foreground");
function show(group: string, tab: string) {
  editor.state.focused = group;
  editor.activate(group, tab);
}
const back = () => (mobileDetail.value = false);
function more(e: MouseEvent) {
  const s = store.selected;
  if (!s) return;
  openMenu(e, [
    { label: t("session.branch", { branch: s.mounts[0]?.branch ?? "" }), disabled: true, action: () => {} },
    { label: t("session.history"), action: () => (store.view = { kind: "audit", scope: { session: s.id } }) },
    { label: t("sessionPicker.rename"), action: () => (store.renaming = s.id) },
    !!s.resumable && { label: t("session.resume"), action: () => store.resume() },
    !!s.raceId && { label: t("session.showRace"), action: () => store.showRace(s.raceId!) },
  ]);
}
</script>

<template>
  <main class="flex h-full min-h-0 flex-col">
    <header class="flex shrink-0 items-center gap-1 border-b px-1 py-1">
      <button type="button" class="grid size-10 shrink-0 place-items-center rounded-md text-muted-foreground active:bg-accent" :aria-label="t('session.backToList')" @click="back"><ChevronLeft class="size-6" /></button>
      <RenameField v-if="store.selected && store.renaming === store.selected.id" :key="store.selected.id" />
      <span v-else class="min-w-0 flex-1 truncate text-sm font-medium">{{ store.selected?.title ?? t("nav.sessions") }}</span>
      <StateBadge v-if="store.selected" :state="store.selected.state" class="shrink-0" />
      <button type="button" class="grid size-10 shrink-0 place-items-center rounded-md text-muted-foreground active:bg-accent" :aria-label="t('common.more')" @click="more"><Ellipsis class="size-5" /></button>
    </header>
    <div class="flex shrink-0 gap-1 overflow-x-auto border-b px-2 py-1.5" role="tablist">
      <button v-for="v in viewsBefore" :key="v.key" type="button" role="tab" :aria-selected="showing(v)" :class="chip(showing(v))" @click="openView(v)"><component :is="v.icon" class="size-3.5" />{{ v.label }}</button>
      <button type="button" :class="chip(false)" @click="openFiles"><FolderTree class="size-3.5" />{{ t("session.files") }}</button>
      <button v-for="v in viewsAfter" :key="v.key" type="button" role="tab" :aria-selected="showing(v)" :class="chip(showing(v))" @click="openView(v)"><component :is="v.icon" class="size-3.5" />{{ v.label }}</button>
      <button v-if="hiddenPreviewCount" type="button" :class="chip(false)" :aria-pressed="showAllPreviews" @click="showAllPreviews = !showAllPreviews">{{ showAllPreviews ? t("preview.useful") : t("preview.all", { n: hiddenPreviewCount }) }}</button>
      <button v-for="x in files" :key="x.id" type="button" role="tab" :aria-selected="x.active" :class="chip(x.active)" @click="show(x.group, x.id)">
        <component :is="fileIcon(fileName(x.path)).icon" class="size-3.5" />{{ fileName(x.path) }}
      </button>
    </div>
    <SessionMessages />
    <div class="relative min-h-0 flex-1">
      <KeepAlive :max="12">
        <TabContent v-if="current" :key="current.tab.id" :tab="current.tab" />
      </KeepAlive>
    </div>
  </main>
</template>
