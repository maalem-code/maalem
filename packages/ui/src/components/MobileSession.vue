<script setup lang="ts">
import { ChevronLeft, Ellipsis, Eye, GitCompareArrows, MessageSquare } from "@lucide/vue";
import { computed } from "vue";
import StateBadge from "./StateBadge.vue";
import TabContent from "./TabContent.vue";
import { openMenu } from "@/lib/contextmenu";
import { groups, type Panel, type Tab } from "@/lib/editorlayout";
import { fileIcon } from "@/lib/fileicon";
import { mobileDetail } from "@/lib/mobile";
import { previewEntries, previewSub } from "@/lib/preview";
import { cn } from "@/lib/utils";
import { useEditor } from "@/stores/editor";
import { useMaalem } from "@/stores/maalem";

/** One session full screen on a phone: a header with a back arrow, the open views as chips (Transcript, Review, Aperçu, files), one view at a time. */
const store = useMaalem();
const editor = useEditor();
const PANELS: Record<Panel, { label: string; icon: typeof Eye }> = {
  transcript: { label: "Transcript", icon: MessageSquare },
  review: { label: "Review", icon: GitCompareArrows },
  preview: { label: "Aperçu", icon: Eye },
};
const all = computed(() => groups(editor.state.root).flatMap((g) => g.tabs.map((t) => ({ group: g.id, tab: t, active: g.id === editor.state.focused && g.active === t.id }))));
const current = computed(() => all.value.find((x) => x.active) ?? all.value[0]);
const label = (t: Tab) => (t.kind === "panel" ? PANELS[t.panel] : { label: t.path.split("/").pop() ?? t.path, icon: fileIcon(t.path.split("/").pop() ?? t.path).icon });
function show(group: string, tab: string) {
  editor.state.focused = group;
  editor.activate(group, tab);
}
const back = () => (mobileDetail.value = false);
function more(e: MouseEvent) {
  const s = store.selected;
  if (!s) return;
  openMenu(e, [
    { label: `Branche : ${s.mounts[0]?.branch ?? ""}`, disabled: true, action: () => {} },
    { label: "Historique", action: () => (store.view = { kind: "audit", scope: { session: s.id } }) },
    !!s.resumable && { label: "Reprendre", action: () => store.resume() },
    !!s.raceId && { label: "Voir la course", action: () => store.showRace(s.raceId!) },
  ]);
}
</script>

<template>
  <main class="flex h-full min-h-0 flex-col">
    <header class="flex shrink-0 items-center gap-1 border-b px-1 py-1">
      <button type="button" class="grid size-10 shrink-0 place-items-center rounded-md text-muted-foreground active:bg-accent" aria-label="Retour à la liste" @click="back"><ChevronLeft class="size-6" /></button>
      <span class="min-w-0 flex-1 truncate text-sm font-medium">{{ store.selected?.title ?? "Session" }}</span>
      <StateBadge v-if="store.selected" :state="store.selected.state" class="shrink-0" />
      <button type="button" class="grid size-10 shrink-0 place-items-center rounded-md text-muted-foreground active:bg-accent" aria-label="Plus" @click="more"><Ellipsis class="size-5" /></button>
    </header>
    <div class="flex shrink-0 gap-1 overflow-x-auto border-b px-2 py-1.5" role="tablist">
      <button
        v-for="x in all"
        :key="x.tab.id"
        type="button"
        role="tab"
        :aria-selected="x.active"
        :class="cn('flex min-h-9 shrink-0 items-center gap-1.5 rounded-full px-3 text-xs', x.active ? 'bg-accent text-foreground' : 'text-muted-foreground')"
        @click="show(x.group, x.tab.id)"
      >
        <component :is="label(x.tab).icon" class="size-3.5" />{{ label(x.tab).label }}
      </button>
    </div>
    <div v-if="current?.tab.kind === 'panel' && current.tab.panel === 'preview'" class="flex shrink-0 gap-1 overflow-x-auto border-b px-2 py-1.5" role="tablist" aria-label="Aperçu">
      <button v-for="e in previewEntries" :key="e.key" type="button" role="tab" :aria-selected="previewSub === e.key" :class="cn('min-h-9 shrink-0 rounded-full px-3 text-xs', previewSub === e.key ? 'bg-accent text-foreground' : 'text-muted-foreground')" @click="previewSub = e.key">{{ e.label }}</button>
    </div>
    <div class="relative min-h-0 flex-1">
      <KeepAlive :max="12">
        <TabContent v-if="current" :key="current.tab.id" :tab="current.tab" />
      </KeepAlive>
    </div>
  </main>
</template>
