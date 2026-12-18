<script setup lang="ts">
import { BellRing, Gauge, PanelLeftClose, PanelLeftOpen, MessagesSquare, AppWindow, Boxes, Check, ChevronRight, Copy, ExternalLink, FolderGit2, GitBranch, ListChecks, LogOut, Play, Plus, ShieldQuestion, Square, Settings, Trash2, Undo2, Users } from "@lucide/vue";
import { computed, ref } from "vue";
import StateBadge from "./StateBadge.vue";
import NewSessionForm from "./NewSessionForm.vue";
import SidebarRepos from "./SidebarRepos.vue";
import { ATTENTION_LABEL } from "@/lib/attention";
import { copyText, openMenu } from "@/lib/contextmenu";
import { activePanel, CORE_ITEMS } from "@/lib/activity";
import { activityItems } from "@/extensions/host";
import { sidebarOpen } from "@/lib/layout";
import { isMobile } from "@/lib/mobile";
import { cn } from "@/lib/utils";
import { useMaalem } from "@/stores/maalem";

const store = useMaalem();
const newTask = ref("");
const newWorkspace = ref("");
const creatingWorkspace = ref(false);
function addWorkspace() {
  if (!newWorkspace.value.trim()) return;
  store.createWorkspace(newWorkspace.value.trim());
  newWorkspace.value = "";
  creatingWorkspace.value = false;
}
const adding = ref(false);
const newSession = ref(false);
// reviewer sessions (reviewOf) are reached from the diff; they stay out of the list unless asked
const showReviewers = ref(false);
const reviewerCount = computed(() => store.wsSessions.filter((s) => s.reviewOf).length);
const listed = computed(() => (showReviewers.value ? store.wsSessions : store.wsSessions.filter((s) => !s.reviewOf)));
const extPanel = computed(() => activityItems.value.find((i) => i.key === activePanel.value && i.panel));
const title = computed(() => extPanel.value?.label ?? CORE_ITEMS.find((c) => c.key === activePanel.value)?.label ?? "Sessions");
function addTask() {
  if (!newTask.value.trim()) return;
  store.createTask(newTask.value.trim(), "", []);
  newTask.value = "";
  adding.value = false;
}
function sessionMenu(e: MouseEvent, s: (typeof store.wsSessions)[number]) {
  openMenu(e, [
    { label: "Ouvrir", icon: ExternalLink, action: () => store.select(s.id) },
    s.resumable && { label: "Reprendre", icon: Play, action: () => (store.select(s.id), store.resume()) },
    (s.state === "working" || s.state === "waiting-approval") && { label: "Interrompre", icon: Square, action: () => (store.select(s.id), store.cancel()) },
    { separator: true },
    s.mounts[0] && { label: "Copier le nom de la branche", icon: GitBranch, action: () => copyText(s.mounts[0]!.branch, "Branche copiée") },
    { label: "Copier le chemin du worktree", icon: Copy, action: () => copyText(s.cwd, "Chemin copié") },
    { label: "Copier le titre", icon: Copy, action: () => copyText(s.title, "Titre copié") },
  ]);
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

    <div v-if="store.workspaces.length" class="border-b px-3 py-2">
      <div class="flex items-center gap-1.5">
        <Boxes class="size-3.5 shrink-0 text-muted-foreground" />
        <select
          class="h-7 min-w-0 flex-1 rounded-md border bg-background px-2 text-xs font-medium"
          :value="store.workspace?.id"
          aria-label="Workspace"
          @change="store.openWorkspace(($event.target as HTMLSelectElement).value)"
        >
          <option v-for="w in store.workspaces" :key="w.id" :value="w.id">{{ w.name }}</option>
        </select>
        <button v-if="store.workspace" type="button" class="rounded p-1 hover:bg-accent" title="Ouvrir ce workspace dans une nouvelle fenêtre" @click="store.openWorkspaceWindow(store.workspace!.id)"><AppWindow class="size-3.5" /></button>
        <button v-if="store.isAdmin" type="button" class="rounded p-1 hover:bg-accent" title="Nouveau workspace" @click="creatingWorkspace = !creatingWorkspace"><Plus class="size-3.5" /></button>
      </div>
      <form v-if="creatingWorkspace" class="pt-1.5" @submit.prevent="addWorkspace">
        <input v-model="newWorkspace" autofocus placeholder="Nom du workspace, Entrée pour créer" class="h-7 w-full rounded-md border bg-background px-2 text-xs" @keydown.esc="creatingWorkspace = false" />
      </form>
    </div>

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

    <!-- sessions: what needs the human first, then everything -->
    <template v-else>
      <section v-if="store.attention.length" class="shrink-0 border-b bg-amber-500/5" aria-label="À traiter">
        <div class="flex items-center gap-1.5 px-3 pb-0.5 pt-1.5 text-[11px] uppercase tracking-wide text-amber-300">
          <BellRing class="size-3.5" /> À traiter <span class="tabular-nums">{{ store.attention.length }}</span>
        </div>
        <button
          v-for="i in store.attention"
          :key="i.sessionId"
          type="button"
          class="flex w-full items-center gap-2 px-3 py-1 text-left text-[12px] hover:bg-accent/50"
          @click="store.select(i.sessionId)"
        >
          <span :class="cn('size-1.5 shrink-0 rounded-full', i.kind === 'approval' && 'bg-amber-400', i.kind === 'error' && 'bg-red-400', i.kind === 'handoff' && 'bg-sky-400', i.kind === 'done' && 'bg-emerald-400')" />
          <span class="min-w-0 flex-1 truncate">{{ i.title }}</span>
          <span class="shrink-0 text-[11px] text-muted-foreground">{{ i.count > 1 ? `${i.count} · ` : "" }}{{ ATTENTION_LABEL[i.kind] }}</span>
        </button>
      </section>
      <section class="flex min-h-0 flex-1 flex-col">
        <div class="flex items-center gap-1 px-3 pb-1 pt-1.5 text-[11px] uppercase tracking-wide text-muted-foreground">
          <MessagesSquare class="size-3.5" /> Sessions <span class="tabular-nums">{{ listed.length }}</span>
          <button v-if="reviewerCount" type="button" :class="cn('ml-1 rounded px-1 text-[10px] normal-case hover:bg-accent', showReviewers && 'bg-accent')" :title="showReviewers ? 'Masquer les sessions de relecture' : 'Afficher les sessions de relecture'" @click="showReviewers = !showReviewers">{{ reviewerCount }} relecture{{ reviewerCount > 1 ? 's' : '' }}</button>
          <button type="button" :class="cn('ml-auto rounded p-0.5 hover:bg-accent', newSession && 'bg-accent')" title="Nouvelle session" @click="newSession = !newSession"><Plus class="size-3.5" /></button>
        </div>
        <NewSessionForm v-if="newSession" class="max-h-[60%] shrink-0 overflow-y-auto border-y" @created="newSession = false" />
        <nav class="min-h-0 flex-1 overflow-y-auto">
          <p v-if="!listed.length && !newSession" class="px-3 py-2 text-xs text-muted-foreground">Aucune session. <button type="button" class="underline" @click="newSession = true">En créer une</button></p>
          <button
            v-for="s in listed"
            :key="s.id"
            type="button"
            :class="cn('block w-full px-3 py-1.5 text-left transition-colors hover:bg-accent/50', s.id === store.selectedId && store.view.kind === 'session' && 'bg-accent')"
            @click="store.select(s.id)"
            @contextmenu="sessionMenu($event, s)"
          >
            <div class="flex items-center gap-2">
              <span class="min-w-0 flex-1 truncate text-[13px]">{{ s.title }}</span>
              <StateBadge :state="s.state" class="shrink-0" />
            </div>
            <div class="mt-0.5 flex items-center gap-1 text-[11px] text-muted-foreground">
              <span class="truncate font-mono">{{ s.mounts.map((m) => m.name).join(" + ") }}</span>
              <template v-if="s.taskId && store.taskOf(s.taskId)"><ListChecks class="ml-1 size-3 shrink-0" /><span class="truncate">{{ store.taskOf(s.taskId)!.title }}</span></template>
            </div>
            <div v-if="s.inboxPending" class="mt-0.5 text-[11px] text-sky-300">{{ s.inboxPending }} message(s) d'une autre session</div>
          </button>
        </nav>
      </section>
    </template>
  </aside>
</template>
