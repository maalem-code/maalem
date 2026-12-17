<script setup lang="ts">
import { Columns2, Eye, GitCompareArrows, MessageSquare, Plus, Rows2, X } from "@lucide/vue";
import { computed, provide, ref } from "vue";
import TabContent from "./TabContent.vue";
import { openMenu, type MenuItem } from "@/lib/contextmenu";
import type { Group, Panel, Side, Tab } from "@/lib/editorlayout";
import { fileIcon } from "@/lib/fileicon";
import { cn } from "@/lib/utils";
import { useEditor } from "@/stores/editor";

const props = defineProps<{ group: Group }>();
const editor = useEditor();
provide("editorGroup", props.group.id);

const PANELS: Record<Panel, { label: string; icon: typeof Eye }> = {
  transcript: { label: "Transcript", icon: MessageSquare },
  review: { label: "Review", icon: GitCompareArrows },
  preview: { label: "Aperçu", icon: Eye },
};
const meta = (t: Tab) => {
  if (t.kind === "panel") return { ...PANELS[t.panel], color: "", title: PANELS[t.panel].label };
  const name = t.path.split("/").pop() ?? t.path;
  const { icon, color } = fileIcon(name);
  return { label: name, icon, color, title: t.path };
};
const active = computed(() => props.group.tabs.find((t) => t.id === props.group.active));
const focused = computed(() => editor.state.focused === props.group.id);
const focus = () => (editor.state.focused = props.group.id);

function split(side: Side, tabId = props.group.active) {
  if (tabId) editor.split(props.group.id, side, tabId);
}
function tabMenu(e: MouseEvent, t: Tab) {
  const many = props.group.tabs.length > 1;
  openMenu(e, [
    { label: "Fermer", action: () => editor.close(t.id) },
    { label: "Fermer les autres", disabled: !many, action: () => editor.closeOthers(t.id) },
    { separator: true },
    { label: "Fractionner à droite", disabled: !many, action: () => split("right", t.id) },
    { label: "Fractionner vers le bas", disabled: !many, action: () => split("bottom", t.id) },
    { label: "Fractionner à gauche", disabled: !many, action: () => split("left", t.id) },
    { label: "Fractionner vers le haut", disabled: !many, action: () => split("top", t.id) },
  ]);
}
function addMenu(e: MouseEvent) {
  const open = new Set(props.group.tabs.map((t) => t.id));
  const items: MenuItem[] = (Object.keys(PANELS) as Panel[]).map((p) => ({ label: PANELS[p].label, icon: PANELS[p].icon, disabled: open.has(`panel:${p}`), action: () => editor.openPanel(p, props.group.id) }));
  openMenu(e, items);
}

// dragging a tab: dropping in the middle moves it here, dropping near an edge splits that way
const zone = ref<Side | "center" | null>(null);
const body = ref<HTMLElement>();
function zoneAt(e: DragEvent): Side | "center" {
  const r = body.value!.getBoundingClientRect();
  const x = (e.clientX - r.left) / r.width;
  const y = (e.clientY - r.top) / r.height;
  const edge = 0.25;
  const d = { left: x, right: 1 - x, top: y, bottom: 1 - y };
  const [side, v] = (Object.entries(d) as [Side, number][]).sort((a, b) => a[1] - b[1])[0]!;
  return v < edge ? side : "center";
}
function onDrop(e: DragEvent) {
  const id = e.dataTransfer?.getData("application/x-maalem-tab");
  const z = zone.value;
  zone.value = null;
  editor.dragging = null;
  if (!id || !z) return;
  if (z === "center") editor.move(id, props.group.id);
  else editor.split(props.group.id, z, id);
}
const overlay = computed(() => {
  const z = zone.value;
  if (!z) return "";
  return { center: "inset-0", left: "inset-y-0 left-0 w-1/2", right: "inset-y-0 right-0 w-1/2", top: "inset-x-0 top-0 h-1/2", bottom: "inset-x-0 bottom-0 h-1/2" }[z];
});
function dragStart(e: DragEvent, t: Tab) {
  e.dataTransfer?.setData("application/x-maalem-tab", t.id);
  if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
  editor.dragging = t.id;
}
</script>

<template>
  <section :class="cn('flex h-full min-h-0 min-w-0 flex-col bg-background', focused && 'ring-1 ring-inset ring-ring/30')" @mousedown.capture="focus">
    <div class="flex shrink-0 items-stretch border-b bg-muted/30" @dragover.prevent @drop.prevent="(e) => { const id = e.dataTransfer?.getData('application/x-maalem-tab'); editor.dragging = null; if (id) editor.move(id, group.id); }">
      <div class="flex min-w-0 flex-1 items-stretch overflow-x-auto" role="tablist">
        <button
          v-for="t in group.tabs"
          :key="t.id"
          type="button"
          role="tab"
          draggable="true"
          :aria-selected="t.id === group.active"
          :title="meta(t).title"
          :class="cn('group flex max-w-[14rem] shrink-0 items-center gap-1.5 border-r px-3 py-1.5 text-xs', t.id === group.active ? 'bg-background text-foreground' : 'text-muted-foreground hover:bg-accent/40')"
          @click="editor.activate(group.id, t.id)"
          @auxclick.middle.prevent="editor.close(t.id)"
          @contextmenu="tabMenu($event, t)"
          @dragstart="dragStart($event, t)"
          @dragend="editor.dragging = null"
        >
          <component :is="meta(t).icon" :class="cn('size-3.5 shrink-0', meta(t).color)" />
          <span class="truncate">{{ meta(t).label }}</span>
          <span class="ml-1 grid size-4 shrink-0 place-items-center rounded opacity-0 hover:bg-accent group-hover:opacity-100" :class="t.id === group.active && 'opacity-60'" title="Fermer" @click.stop="editor.close(t.id)"><X class="size-3" /></span>
        </button>
      </div>
      <div class="flex shrink-0 items-center gap-0.5 px-1 text-muted-foreground">
        <button type="button" class="rounded p-1 hover:bg-accent" title="Ouvrir une vue" @click="addMenu"><Plus class="size-3.5" /></button>
        <button type="button" class="rounded p-1 hover:bg-accent disabled:opacity-30" :disabled="group.tabs.length < 2" title="Fractionner à droite" @click="split('right')"><Columns2 class="size-3.5" /></button>
        <button type="button" class="rounded p-1 hover:bg-accent disabled:opacity-30" :disabled="group.tabs.length < 2" title="Fractionner vers le bas" @click="split('bottom')"><Rows2 class="size-3.5" /></button>
      </div>
    </div>
    <div ref="body" class="relative min-h-0 flex-1">
      <KeepAlive :max="24">
        <TabContent v-if="active" :key="active.id" :tab="active" />
      </KeepAlive>
      <div v-if="!active" class="grid h-full place-items-center text-sm text-muted-foreground">Aucun onglet. Ouvrez un fichier dans la barre latérale, ou une vue avec « + ».</div>
      <!-- while a tab is dragged this layer catches the drop (iframes would swallow it) -->
      <div v-if="editor.dragging" class="absolute inset-0 z-20" @dragover.prevent="zone = zoneAt($event)" @dragleave.self="zone = null" @drop.prevent="onDrop">
        <div v-if="zone" :class="cn('pointer-events-none absolute border border-ring bg-ring/15', overlay)" />
      </div>
    </div>
  </section>
</template>
