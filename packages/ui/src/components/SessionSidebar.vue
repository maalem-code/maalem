<script setup lang="ts">
import { Check, Copy, ExternalLink, ListChecks, PanelLeftClose, PanelLeftOpen, Plus, ShieldQuestion, Trash2, Undo2, ChevronRight } from "@lucide/vue";
import { computed, ref } from "vue";
import SessionPicker from "./SessionPicker.vue";
import SidebarRepos from "./SidebarRepos.vue";
import WorkspaceSelect from "./WorkspaceSelect.vue";
import { copyText, openMenu } from "@/lib/contextmenu";
import { activePanel, CORE_ITEMS } from "@/lib/activity";
import { activityItems } from "@/extensions/host";
import { sidebarOpen } from "@/lib/layout";
import { isMobile } from "@/lib/mobile";
import { cn } from "@/lib/utils";
import { useMaalem } from "@/stores/maalem";
import { useI18n } from "vue-i18n";

const store = useMaalem();
const { t } = useI18n();
const newTask = ref("");
const adding = ref(false);
const extPanel = computed(() => activityItems.value.find((i) => i.key === activePanel.value && i.panel));
const title = computed(() => extPanel.value?.label ?? CORE_ITEMS.find((c) => c.key === activePanel.value)?.label ?? t("activity.sessions"));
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
    <div class="flex items-center gap-2 border-b px-3 py-2">
      <span class="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{{ title }}</span>
      <button v-if="!isMobile" type="button" class="ml-auto rounded p-1 text-muted-foreground hover:bg-accent" :title="sidebarOpen ? t('sessionSidebar.hidePanel') : t('sessionSidebar.pinPanel')" @click="sidebarOpen = !sidebarOpen">
        <PanelLeftClose v-if="sidebarOpen" class="size-4" /><PanelLeftOpen v-else class="size-4" />
      </button>
    </div>

    <WorkspaceSelect v-if="isMobile" />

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

    <!-- the repositories as an explorer -->
    <SidebarRepos v-else-if="activePanel === 'explorer'" />

    <!-- tasks -->
    <section v-else-if="activePanel === 'tasks'" class="flex min-h-0 flex-1 flex-col">
      <div class="flex items-center gap-1 px-3 pb-1 pt-2 text-[0.6875rem] uppercase tracking-wide text-muted-foreground">
        <ListChecks class="size-3.5" /> {{ t("sessionSidebar.tasks") }} <span class="tabular-nums">{{ store.wsTasks.length }}</span>
        <button type="button" :class="cn('ml-auto rounded p-0.5 hover:bg-accent', adding && 'bg-accent')" :title="t('sessionSidebar.newTask')" @click="adding = !adding"><Plus class="size-3.5" /></button>
      </div>
      <form v-if="adding" class="px-3 pb-1" @submit.prevent="addTask">
        <input v-model="newTask" autofocus :placeholder="t('sessionSidebar.taskTitlePlaceholder')" class="h-7 w-full rounded-md border bg-background px-2 text-xs" @keydown.esc="adding = false" />
      </form>
      <div class="min-h-0 flex-1 overflow-y-auto pb-1">
        <p v-if="!store.wsTasks.length" class="px-4 py-1 text-xs text-muted-foreground">{{ t("sessionSidebar.noTask") }}</p>
        <button
          v-for="task in store.wsTasks"
          :key="task.id"
          type="button"
          :class="cn('flex w-full items-center gap-2 px-4 py-1.5 text-left text-xs hover:bg-accent/50', store.view.kind === 'task' && store.view.id === task.id && 'bg-accent')"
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
  </aside>
</template>
