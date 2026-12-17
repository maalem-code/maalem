<script setup lang="ts">
import { Boxes, FolderGit2, ListChecks, LogOut, Plus, ShieldQuestion, Users } from "@lucide/vue";
import { ref } from "vue";
import StateBadge from "./StateBadge.vue";
import NewSessionForm from "./NewSessionForm.vue";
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
function addTask() {
  if (!newTask.value.trim()) return;
  store.createTask(newTask.value.trim(), "", []);
  newTask.value = "";
  adding.value = false;
}
const sessionsOf = (id: string) => store.sessions.filter((s) => s.taskId === id).length;
const pendingOf = (id: string) => store.pendingHandoffs.filter((h) => h.taskId === id).length;
</script>

<template>
  <aside class="flex h-full min-h-0 flex-col border-r bg-card/40">
    <div class="flex items-center gap-2 border-b px-4 py-3">
      <span class="font-semibold tracking-tight">Maalem</span>
      <span class="ml-auto flex items-center gap-1.5 text-xs text-muted-foreground">
        <span :class="cn('size-2 rounded-full', store.connected ? 'bg-emerald-500' : 'bg-red-500')" />
        {{ store.connected ? "connecté" : "hors ligne" }}
      </span>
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

    <div v-if="store.workspace" class="border-b">
      <div class="flex items-center gap-2 px-4 pt-2 text-[11px] uppercase tracking-wide text-muted-foreground">
        <ListChecks class="size-3.5" /> Tâches
        <button type="button" class="ml-auto rounded p-0.5 hover:bg-accent" title="Nouvelle tâche" @click="adding = !adding"><Plus class="size-3.5" /></button>
      </div>
      <form v-if="adding" class="px-3 pt-1" @submit.prevent="addTask">
        <input v-model="newTask" autofocus placeholder="Titre de la tâche, Entrée pour créer" class="h-7 w-full rounded-md border bg-background px-2 text-xs" @keydown.esc="adding = false" />
      </form>
      <div class="max-h-32 overflow-y-auto py-1">
        <p v-if="!store.wsTasks.length" class="px-4 py-1 text-xs text-muted-foreground">Aucune tâche.</p>
        <button
          v-for="t in store.wsTasks"
          :key="t.id"
          type="button"
          :class="cn('flex w-full items-center gap-2 px-4 py-1 text-left text-xs hover:bg-accent/50', store.view.kind === 'task' && store.view.id === t.id && 'bg-accent')"
          @click="store.showTask(t.id)"
        >
          <span :class="cn('truncate', t.status === 'done' && 'text-muted-foreground line-through')">{{ t.title }}</span>
          <span v-if="pendingOf(t.id)" class="ml-auto shrink-0 rounded bg-sky-500/20 px-1 text-sky-300" title="Propositions à valider">{{ pendingOf(t.id) }}</span>
          <span :class="cn('shrink-0 text-muted-foreground', !pendingOf(t.id) && 'ml-auto')">{{ sessionsOf(t.id) }}</span>
        </button>
      </div>
      <button
        type="button"
        :class="cn('flex w-full items-center gap-2 border-t px-4 py-1.5 text-left text-xs hover:bg-accent/50', (store.view.kind === 'workspace' || store.view.kind === 'repo') && 'bg-accent')"
        @click="store.showWorkspace()"
      >
        <FolderGit2 class="size-3.5" /> Dépôts du workspace <span class="ml-auto text-muted-foreground">{{ store.wsRepos.length }}</span>
      </button>
      <button
        type="button"
        :class="cn('flex w-full items-center gap-2 border-t px-4 py-1.5 text-left text-xs hover:bg-accent/50', store.view.kind === 'team' && 'bg-accent')"
        @click="store.showTeam()"
      >
        <Users class="size-3.5" /> Équipe
        <span class="ml-auto flex items-center gap-1 text-muted-foreground"><span class="size-1.5 rounded-full bg-emerald-500" />{{ store.users.filter((u) => u.online).length }} / {{ store.users.filter((u) => !u.revoked).length }}</span>
      </button>
    </div>

    <div v-if="store.me" class="flex items-center gap-2 border-t border-b px-4 py-1.5 text-xs">
      <span class="min-w-0 truncate">Connecté : <span class="font-medium">{{ store.me.name }}</span></span>
      <button type="button" class="ml-auto text-muted-foreground hover:text-foreground" title="Se déconnecter" @click="store.logout()"><LogOut class="size-3.5" /></button>
    </div>

    <nav class="min-h-0 flex-1 overflow-y-auto">
      <p v-if="!store.wsSessions.length" class="p-4 text-sm text-muted-foreground">Aucune session. Créez-en une ci-dessous.</p>
      <button
        v-for="s in store.wsSessions"
        :key="s.id"
        type="button"
        :class="cn('block w-full border-b px-4 py-3 text-left transition-colors hover:bg-accent/50', s.id === store.selectedId && store.view.kind === 'session' && 'bg-accent')"
        @click="store.select(s.id)"
      >
        <div class="truncate text-sm font-medium">{{ s.title }}</div>
        <div class="mt-1.5 flex items-center gap-2">
          <StateBadge :state="s.state" />
          <span class="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
            <FolderGit2 class="size-3 shrink-0" /><span class="truncate font-mono">{{ s.mounts.map((m) => m.name).join(" + ") }}</span>
          </span>
        </div>
        <div v-if="s.inboxPending" class="mt-1 text-[11px] text-sky-300">{{ s.inboxPending }} message(s) d'une autre session en attente</div>
        <div v-if="s.taskId && store.taskOf(s.taskId)" class="mt-1 flex items-center gap-1 text-[11px] text-muted-foreground">
          <ListChecks class="size-3 shrink-0" /><span class="truncate">{{ store.taskOf(s.taskId)!.title }}</span>
        </div>
      </button>
    </nav>

    <NewSessionForm v-if="store.workspace" />
  </aside>
</template>
