<script setup lang="ts">
import { Check, ChevronRight, Copy, ExternalLink, PanelLeftClose, Plus, RefreshCw, ShieldQuestion, Trash2, Undo2 } from "@lucide/vue";
import { computed, ref } from "vue";
import AttentionList from "./AttentionList.vue";
import SessionPicker from "./SessionPicker.vue";
import SidebarRepos from "./SidebarRepos.vue";
import WorkspaceSelect from "./WorkspaceSelect.vue";
import { copyText, openMenu } from "@/lib/contextmenu";
import { activePanel, CORE_ITEMS } from "@/lib/activity";
import { activityItems } from "@/extensions/host";
import { panelPart, sidebarOpen, type PanelPart } from "@/lib/layout";
import { askNewSession, newSessionOpen } from "@/lib/newsession";
import { isMobile } from "@/lib/mobile";
import { cn } from "@/lib/utils";
import { useMaalem } from "@/stores/maalem";
import { useI18n } from "vue-i18n";

const store = useMaalem();
const { t } = useI18n();
const newTask = ref("");
const adding = ref(false);
const showFiles = computed(() => !!store.selected && store.view.kind !== "external");
// a part that is not there any more (no session open) gives way to the sessions
const part = computed<PanelPart | "">({ get: () => (panelPart.value === "files" && !showFiles.value ? "sessions" : panelPart.value), set: (v) => (panelPart.value = v) });
const changedCount = computed(() => Object.keys(store.changedFiles[store.selectedId ?? ""] ?? {}).length);
// one repository has no line of its own under the title: the title holds what that line would
const lone = computed(() => (store.wsRepos.length === 1 ? store.wsRepos[0]! : undefined));
const loneChanges = computed(() => Object.keys(store.repoFiles[lone.value?.id ?? ""]?.changed ?? {}).length);
const reposList = ref<InstanceType<typeof SidebarRepos> | null>(null);
const parts = computed<{ key: PanelPart; label: string; about: string }[]>(() => [
  // one repository is named, several are counted; open, the list under it says the rest
  lone.value
    ? { key: "repos", label: t("explorer.repo"), about: [lone.value.name, loneChanges.value && t("explorer.changedShort", { count: loneChanges.value }, loneChanges.value)].filter(Boolean).join(" · ") }
    : { key: "repos", label: t("explorer.repoCount", { count: store.wsRepos.length }, store.wsRepos.length), about: part.value === "repos" ? "" : store.wsRepos.map((r) => r.name).join(", ") },
  { key: "sessions", label: t("sessionPicker.sessions"), about: part.value !== "sessions" && showFiles.value ? store.selected!.title : "" },
  ...(showFiles.value ? [{ key: "files" as const, label: t("session.files"), about: changedCount.value ? t("explorer.changedShort", { count: changedCount.value }, changedCount.value) : store.selected!.title }] : []),
]);
const extPanel = computed(() => activityItems.value.find((i) => i.key === activePanel.value && i.panel));
const title = computed(() => extPanel.value?.label ?? (isMobile.value && activePanel.value === "explorer" ? t("session.files") : undefined) ?? CORE_ITEMS.find((c) => c.key === activePanel.value)?.label ?? t("activity.sessions"));
function addTask() {
  if (!newTask.value.trim()) return;
  store.createTask(newTask.value.trim(), "", []);
  newTask.value = "";
  adding.value = false;
}
function taskMenu(e: MouseEvent, task: (typeof store.wsTasks)[number]) {
  openMenu(e, [
    { label: t("sessionSidebar.open"), icon: ExternalLink, action: () => store.showTask(task.id) },
    task.status === "open" ? { label: t("sessionSidebar.markDone"), icon: Check, action: () => store.updateTask(task.id, { status: "done" }) } : { label: t("sessionSidebar.reopen"), icon: Undo2, action: () => store.updateTask(task.id, { status: "open" }) },
    { label: t("sessionSidebar.copyTitle"), icon: Copy, action: () => copyText(task.title, t("sessionSidebar.titleCopied")) },
    { separator: true },
    { label: t("sessionSidebar.deleteTask"), icon: Trash2, danger: true, action: () => confirm(t("sessionSidebar.confirmDelete", { title: task.title })) && store.deleteTask(task.id) },
  ]);
}
const sessionsOf = (id: string) => store.sessions.filter((s) => s.taskId === id).length;
const pendingOf = (id: string) => store.pendingHandoffs.filter((h) => h.taskId === id).length;
</script>

<template>
  <aside class="flex h-full min-h-0 min-w-0 flex-1 flex-col border-r bg-card/40">
    <div class="window-bar flex h-10 shrink-0 items-center gap-2 border-b pl-3 pr-2">
      <WorkspaceSelect v-if="activePanel === 'explorer' && !isMobile && store.workspaces.length" />
      <span v-else class="min-w-0 truncate text-sm font-semibold">{{ title }}</span>
      <button v-if="activePanel === 'tasks'" type="button" :class="cn('ml-auto flex shrink-0 items-center gap-1 rounded px-1.5 py-1 text-xs hover:bg-accent', adding && 'bg-accent')" :title="t('sessionSidebar.newTask')" @click="adding = !adding"><Plus class="size-3.5" /> {{ t("sessionPicker.newShort") }}</button>
      <button v-if="!isMobile" type="button" :class="cn('rounded p-1 text-muted-foreground hover:bg-accent', activePanel !== 'tasks' && 'ml-auto')" :title="t('sessionSidebar.hidePanel')" :aria-label="t('sessionSidebar.hidePanel')" @click="sidebarOpen = false">
        <PanelLeftClose class="size-4" />
      </button>
    </div>

    <div v-if="isMobile" class="flex border-b px-3 py-1.5"><WorkspaceSelect /></div>

    <div v-if="store.pendingTotal" class="flex items-center gap-2 border-b bg-amber-500/10 px-4 py-2 text-xs text-amber-300">
      <ShieldQuestion class="size-4" />
      {{ t("sessionSidebar.pendingApprovals", { count: store.pendingTotal }) }}
    </div>
    <button v-if="store.pendingHandoffs.length" type="button" class="flex min-h-9 shrink-0 items-center gap-2 border-b bg-sky-500/10 px-4 py-2 text-left text-xs text-sky-300 hover:bg-sky-500/20" @click="store.openHandoff(store.pendingHandoffs[0]!)">
      <ShieldQuestion class="size-4" />
      <span class="min-w-0 flex-1">{{ t("sessionSidebar.pendingHandoffs", { count: store.pendingHandoffs.length }) }}</span>
      <ChevronRight class="size-4" />
    </button>

    <p v-if="!store.workspace && !extPanel" class="px-4 py-3 text-xs text-muted-foreground">{{ t("sessionSidebar.chooseWorkspace") }}</p>

    <!-- an extension's own panel -->
    <div v-else-if="extPanel" class="min-h-0 flex-1 overflow-y-auto"><component :is="extPanel.panel" :key="extPanel.key" :api="extPanel.api" /></div>

    <template v-else-if="activePanel === 'explorer' && !isMobile">
      <!-- what the workspace holds: its repositories, the sessions (each on some of them), the files of the open one. One part at a time, as tall as what it holds: the next titles stay right under it -->
      <section v-for="p in parts" :key="p.key" :class="cn('flex flex-col border-b last:border-b-0', part === p.key ? 'min-h-0' : 'shrink-0')" :aria-label="p.label">
        <div class="flex h-9 shrink-0 items-center gap-1 pr-2" @contextmenu="p.key === 'repos' && lone && reposList?.repoMenu($event, lone.id)">
          <button type="button" class="flex h-full min-w-0 flex-1 items-center gap-1.5 overflow-hidden pl-3 text-left text-[0.8125rem] hover:text-foreground" :aria-expanded="part === p.key" :title="p.key === 'repos' ? t('explorer.originals') : undefined" @click="part = part === p.key ? '' : p.key">
            <ChevronRight :class="cn('size-3.5 shrink-0 text-muted-foreground transition-transform', part === p.key && 'rotate-90')" />
            <span class="max-w-full shrink-0 truncate font-medium">{{ p.label }}</span>
            <span class="min-w-0 flex-1 truncate text-xs text-muted-foreground">{{ p.about }}</span>
          </button>
          <template v-if="p.key === 'repos'">
            <button v-if="lone && part === 'repos'" type="button" class="shrink-0 rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground" :title="t('explorer.refresh')" :aria-label="t('explorer.refresh')" @click="store.refreshRepo(lone.id)"><RefreshCw class="size-3.5" /></button>
            <button v-if="store.isAdmin && store.wsRepos.length" type="button" :class="cn('shrink-0 rounded px-1.5 py-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground', store.view.kind === 'external' && !store.view.id && 'bg-accent text-foreground')" :title="t('explorer.changesTitle')" @click="store.showExternal(store.historyAgent)">{{ t("explorer.changes") }}</button>
          </template>
          <button v-else-if="p.key === 'sessions' && !(part === 'sessions' && newSessionOpen)" type="button" class="flex shrink-0 items-center gap-1 rounded px-1.5 py-1 text-xs hover:bg-accent" :title="t('sessionPicker.newSession')" @click="askNewSession"><Plus class="size-3.5" /> {{ t("sessionPicker.newShort") }}</button>
        </div>
        <template v-if="part === p.key">
          <SidebarRepos v-if="p.key === 'repos'" :ref="(c) => (reposList = c as typeof reposList)" only="repos" />
          <SessionPicker v-else-if="p.key === 'sessions'" bare class="min-h-0 flex-1" />
          <SidebarRepos v-else only="session" />
        </template>
      </section>
    </template>
    <SidebarRepos v-else-if="activePanel === 'explorer'" />

    <!-- tasks -->
    <section v-else-if="activePanel === 'tasks'" class="flex min-h-0 flex-1 flex-col">
      <form v-if="adding" class="px-3 py-1.5" @submit.prevent="addTask">
        <input v-model="newTask" @vue:mounted="$event.el.focus()" :placeholder="t('sessionSidebar.taskTitlePlaceholder')" class="h-7 w-full rounded-md border bg-background px-2 text-xs" @keydown.esc="adding = false" />
      </form>
      <div class="min-h-0 flex-1 overflow-y-auto pb-1">
        <p v-if="!store.wsTasks.length" class="px-3 py-2 text-xs text-muted-foreground">{{ t("sessionSidebar.noTask") }}</p>
        <button
          v-for="task in store.wsTasks"
          :key="task.id"
          type="button"
          :class="cn('flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs hover:bg-accent/50', store.view.kind === 'task' && store.view.id === task.id && 'bg-accent hover:bg-accent')"
          @click="store.showTask(task.id)"
          @contextmenu="taskMenu($event, task)"
        >
          <span :class="cn('truncate', task.status === 'done' && 'text-muted-foreground line-through')">{{ task.title }}</span>
          <span v-if="pendingOf(task.id)" class="ml-auto shrink-0 rounded bg-sky-500/20 px-1 text-sky-300">{{ pendingOf(task.id) }}</span>
          <span :class="cn('shrink-0 text-muted-foreground', !pendingOf(task.id) && 'ml-auto')">{{ sessionsOf(task.id) }}</span>
        </button>
      </div>
    </section>

    <!-- sessions (phone list page; on a desktop they live in the activity bar) -->
    <SessionPicker v-else class="min-h-0 flex-1" />
    <AttentionList v-if="!isMobile && !extPanel" class="mt-auto max-h-[40%] shrink-0 border-t" @picked="store.openAttention" />
  </aside>
</template>
