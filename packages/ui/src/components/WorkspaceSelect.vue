<script setup lang="ts">
import { AppWindow, Boxes, Plus } from "@lucide/vue";
import { ref } from "vue";
import { useMaalem } from "@/stores/maalem";

/** The workspace of this window: a selector, open in a new window, create (admins). */
const store = useMaalem();
const newWorkspace = ref("");
const creatingWorkspace = ref(false);
function addWorkspace() {
  if (!newWorkspace.value.trim()) return;
  store.createWorkspace(newWorkspace.value.trim());
  newWorkspace.value = "";
  creatingWorkspace.value = false;
}
</script>

<template>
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
</template>
