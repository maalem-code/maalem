<script setup lang="ts">
import { Check, Copy, ExternalLink, ListChecks, PanelLeftClose, PanelLeftOpen, Plus, ShieldQuestion, Trash2, Undo2 } from "@lucide/vue";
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

const store = useMaalem();
const newTask = ref("");
const adding = ref(false);
const extPanel = computed(() => activityItems.value.find((i) => i.key === activePanel.value && i.panel));
const title = computed(() => extPanel.value?.label ?? CORE_ITEMS.find((c) => c.key === activePanel.value)?.label ?? "Sessions");
function addTask() {
  if (!newTask.value.trim()) return;
  store.createTask(newTask.value.trim(), "", []);
  newTask.value = "";
  adding.value = false;
}
function taskMenu(e: MouseEvent, t: (typeof store.wsTasks)[number]) {
  openMenu(e, [
    { label: "Ouvrir", icon: ExternalLink, action: () => store.showTask(t.id) },
    t.status === "open" ? { label: "Marquer comme terminée", icon: Check, action: () => store.updateTask(t.id, { status: "done" }) } : { label: "Rouvrir", icon: Undo2, action: () => store.updateTask(t.id, { status: "open" }) },
    { label: "Copier le titre", icon: Copy, action: () => copyText(t.title, "Titre copié") },
    { separator: true },
    { label: "Supprimer la tâche…", icon: Trash2, danger: true, action: () => confirm(`Supprimer la tâche « ${t.title} » ? Les sessions restent, détachées de la tâche.`) && store.deleteTask(t.id) },
  ]);
}
const sessionsOf = (id: string) => store.sessions.filter((s) => s.taskId === id).length;
const pendingOf = (id: string) => store.pendingHandoffs.filter((h) => h.taskId === id).length;
</script>

<template>
  <aside class="flex h-full min-h-0 min-w-0 flex-1 flex-col border-r bg-card/40">
    <div class="flex items-center gap-2 border-b px-3 py-2">
      <span class="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{{ title }}</span>
      <button v-if="!isMobile" type="button" class="ml-auto rounded p-1 text-muted-foreground hover:bg-accent" :title="sidebarOpen ? 'Masquer le panneau (Ctrl/⌘ B)' : 'Épingler le panneau (Ctrl/⌘ B)'" @click="sidebarOpen = !sidebarOpen">
        <PanelLeftClose v-if="sidebarOpen" class="size-4" /><PanelLeftOpen v-else class="size-4" />
      </button>
    </div>

    <WorkspaceSelect v-if="isMobile" />

    <div v-if="store.pendingTotal" class="flex items-center gap-2 border-b bg-amber-500/10 px-4 py-2 text-xs text-amber-300">
      <ShieldQuestion class="size-4" />
      {{ store.pendingTotal }} approbation(s) en attente
    </div>
    <div v-if="store.pendingHandoffs.length" class="flex items-center gap-2 border-b bg-sky-500/10 px-4 py-2 text-xs text-sky-300">
      <ShieldQuestion class="size-4" />
      {{ store.pendingHandoffs.length }} proposition(s) entre sessions à valider
    </div>

    <p v-if="!store.workspace && !extPanel" class="px-4 py-3 text-xs text-muted-foreground">Choisissez ou créez un workspace.</p>

    <!-- an extension's own panel -->
    <div v-else-if="extPanel" class="min-h-0 flex-1 overflow-y-auto"><component :is="extPanel.panel" :key="extPanel.key" :api="extPanel.api" /></div>

    <!-- the repositories as an explorer -->
    <SidebarRepos v-else-if="activePanel === 'explorer'" />

    <!-- tasks -->
    <section v-else-if="activePanel === 'tasks'" class="flex min-h-0 flex-1 flex-col">
      <div class="flex items-center gap-1 px-3 pb-1 pt-2 text-[11px] uppercase tracking-wide text-muted-foreground">
        <ListChecks class="size-3.5" /> Tâches <span class="tabular-nums">{{ store.wsTasks.length }}</span>
        <button type="button" :class="cn('ml-auto rounded p-0.5 hover:bg-accent', adding && 'bg-accent')" title="Nouvelle tâche" @click="adding = !adding"><Plus class="size-3.5" /></button>
      </div>
      <form v-if="adding" class="px-3 pb-1" @submit.prevent="addTask">
        <input v-model="newTask" autofocus placeholder="Titre de la tâche, Entrée pour créer" class="h-7 w-full rounded-md border bg-background px-2 text-xs" @keydown.esc="adding = false" />
      </form>
      <div class="min-h-0 flex-1 overflow-y-auto pb-1">
        <p v-if="!store.wsTasks.length" class="px-4 py-1 text-xs text-muted-foreground">Aucune tâche.</p>
        <button
          v-for="t in store.wsTasks"
          :key="t.id"
          type="button"
          :class="cn('flex w-full items-center gap-2 px-4 py-1.5 text-left text-xs hover:bg-accent/50', store.view.kind === 'task' && store.view.id === t.id && 'bg-accent')"
          @click="store.showTask(t.id)"
          @contextmenu="taskMenu($event, t)"
        >
          <span :class="cn('truncate', t.status === 'done' && 'text-muted-foreground line-through')">{{ t.title }}</span>
          <span v-if="pendingOf(t.id)" class="ml-auto shrink-0 rounded bg-sky-500/20 px-1 text-sky-300">{{ pendingOf(t.id) }}</span>
          <span :class="cn('shrink-0 text-muted-foreground', !pendingOf(t.id) && 'ml-auto')">{{ sessionsOf(t.id) }}</span>
        </button>
      </div>
    </section>

    <!-- sessions (phone list page; on a desktop they live in the activity bar) -->
    <SessionPicker v-else class="min-h-0 flex-1" />
  </aside>
</template>
