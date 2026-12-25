<script setup lang="ts">
import { Columns2, Eye, GitCompareArrows, MessageSquare, Rows2, X } from "@lucide/vue";
import { allPreviewEntries, previewSub } from "@/lib/preview";
import { previewView, sessionViews } from "@/lib/sessionviews";
import { computed, provide, ref, type Component } from "vue";
import { useI18n } from "vue-i18n";
import TabContent from "./TabContent.vue";
import { openMenu } from "@/lib/contextmenu";
import { TRANSCRIPT, type Group, type Panel, type Side, type Tab } from "@/lib/editorlayout";
import FileIcon from "@/components/FileIcon.vue";
import { cn } from "@/lib/utils";
import { useEditor } from "@/stores/editor";

const props = defineProps<{ group: Group }>();
const { t: tr } = useI18n();
const editor = useEditor();
provide("editorGroup", props.group.id);

const PANELS: Record<Panel, { label: () => string; icon: typeof Eye }> = {
  transcript: { label: () => tr("session.transcript"), icon: MessageSquare },
  review: { label: () => tr("session.review"), icon: GitCompareArrows },
  preview: { label: () => tr("session.preview"), icon: Eye },
};
const meta = (t: Tab): { label: string; title: string; icon?: Component } => {
  if (t.kind === "panel") {
    // named after what it shows (Terminal, Services…), as in the activity bar
    const sub = t.panel === "preview" ? allPreviewEntries.value.find((e) => e.key === previewSub.value) : undefined;
    if (sub) return { label: sub.label, icon: previewView(sub).icon, title: sub.label };
    const p = PANELS[t.panel];
    return { label: p.label(), icon: p.icon, title: p.label() };
  }
  const name = t.path.split("/").pop() ?? t.path;
  return { label: name, title: t.path };
};
const active = computed(() => props.group.tabs.find((t) => t.id === props.group.active));
// Every tab of the group is listed, views included: the strip is where the layout shows (and where it is changed).
const shown = computed(() => props.group.tabs);
const many = computed(() => editor.groupCount() > 1);
const focused = computed(() => editor.state.focused === props.group.id);
const focus = () => (editor.state.focused = props.group.id);

function split(side: Side, tabId = props.group.active) {
  if (tabId) editor.split(props.group.id, side, tabId);
}
/** The split buttons: with two tabs or more the active one moves to the new group, with one a menu offers a view to show beside it. */
function splitButton(e: MouseEvent, side: Side) {
  if (props.group.tabs.length > 1) return split(side);
  const open = new Set(props.group.tabs.flatMap((t) => (t.kind === "panel" ? [t.panel] : [])));
  const items = sessionViews.value.filter((v) => !open.has(v.panel)).map((v) => ({
    label: v.label,
    icon: v.icon,
    action: () => {
      if (v.sub) previewSub.value = v.sub;
      editor.openBeside(props.group.id, side, { kind: "panel", panel: v.panel });
    },
  }));
  openMenu(e, items.length ? items : [{ label: tr("editor.allShown"), disabled: true, action: () => {} }]);
}
function tabMenu(e: MouseEvent, t: Tab) {
  const many = props.group.tabs.length > 1;
  openMenu(e, [
    { label: tr("editor.close"), disabled: t.id === TRANSCRIPT, action: () => editor.close(t.id) },
    { label: tr("editor.closeOthers"), disabled: !many, action: () => editor.closeOthers(t.id) },
    { separator: true },
    { label: tr("editor.splitRight"), disabled: !many, action: () => split("right", t.id) },
    { label: tr("editor.splitBottom"), disabled: !many, action: () => split("bottom", t.id) },
    { label: tr("editor.splitLeft"), disabled: !many, action: () => split("left", t.id) },
    { label: tr("editor.splitTop"), disabled: !many, action: () => split("top", t.id) },
  ]);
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
    <div class="flex h-8 shrink-0 items-stretch border-b bg-muted/30" @dragover.prevent @drop.prevent="(e) => { const id = e.dataTransfer?.getData('application/x-maalem-tab'); editor.dragging = null; if (id) editor.move(id, group.id); }">
      <div class="flex min-w-0 flex-1 items-stretch overflow-x-auto" role="tablist">
        <button
          v-for="t in shown"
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
          <FileIcon v-if="t.kind === 'file'" :name="t.path" />
          <component :is="meta(t).icon" v-else class="size-3.5 shrink-0" />
          <span class="truncate">{{ meta(t).label }}</span>
          <span v-if="t.id !== TRANSCRIPT" class="ml-1 grid size-4 shrink-0 place-items-center rounded opacity-0 hover:bg-accent group-hover:opacity-100" :class="t.id === group.active && 'opacity-60'" :title="tr('editor.close')" @click.stop="editor.close(t.id)"><X class="size-3" /></span>
        </button>
      </div>
      <div class="flex shrink-0 items-center gap-0.5 px-1 text-muted-foreground">
        <button type="button" class="rounded p-1 hover:bg-accent" :title="tr('editor.splitRight')" @click="splitButton($event, 'right')"><Columns2 class="size-3.5" /></button>
        <button type="button" class="rounded p-1 hover:bg-accent" :title="tr('editor.splitBottom')" @click="splitButton($event, 'bottom')"><Rows2 class="size-3.5" /></button>
        <button v-if="many" type="button" class="rounded p-1 hover:bg-accent" :title="tr('editor.closeGroup')" @click="editor.closeGroup(group.id)"><X class="size-3.5" /></button>
      </div>
    </div>
    <div ref="body" class="relative min-h-0 flex-1">
      <KeepAlive :max="24">
        <TabContent v-if="active" :key="active.id" :tab="active" />
      </KeepAlive>
      <div v-if="!active" class="grid h-full place-items-center text-sm text-muted-foreground">{{ tr("editor.noTab") }}</div>
      <!-- while a tab is dragged this layer catches the drop (iframes would swallow it) -->
      <div v-if="editor.dragging" class="absolute inset-0 z-20" @dragover.prevent="zone = zoneAt($event)" @dragleave.self="zone = null" @drop.prevent="onDrop">
        <div v-if="zone" :class="cn('pointer-events-none absolute border border-ring bg-ring/15', overlay)" />
      </div>
    </div>
  </section>
</template>
