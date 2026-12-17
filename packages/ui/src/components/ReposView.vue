<script setup lang="ts">
import { FolderGit2, Plus, Trash2 } from "@lucide/vue";
import { ref } from "vue";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useMaalem } from "@/stores/maalem";

const store = useMaalem();
const path = ref("");

const used = (repoId: string) => store.sessions.filter((s) => s.mounts.some((m) => m.repoId === repoId)).length;
const tasksOf = (repoId: string) => store.tasks.filter((t) => t.repoIds.includes(repoId)).length;

function add() {
  if (!path.value.trim()) return;
  store.addRepo(path.value.trim());
  path.value = "";
}
</script>

<template>
  <div class="h-full overflow-y-auto p-6">
    <div class="mx-auto flex max-w-3xl flex-col gap-5">
      <div>
        <h2 class="text-lg font-semibold">Dépôts</h2>
        <p class="text-sm text-muted-foreground">
          Un dépôt est enregistré une fois, puis réutilisé par les sessions et les tâches. Chaque session reçoit son propre worktree et sa branche par dépôt.
          Maalem ne modifie pas le dépôt d'origine, mais un agent n'est pas confiné à son worktree : il peut écrire ailleurs sur la machine.
        </p>
      </div>
      <form class="flex gap-2" @submit.prevent="add">
        <Input v-model="path" placeholder="Chemin d'un dépôt git sur la machine du daemon" class="font-mono text-xs" />
        <Button type="submit" size="sm" :disabled="!path.trim() || !store.isAdmin" :title="store.isAdmin ? '' : 'Réservé aux administrateurs'"><Plus class="size-4" /> Ajouter</Button>
      </form>
      <p v-if="!store.repos.length" class="text-sm text-muted-foreground">Aucun dépôt pour l'instant.</p>
      <ul class="flex flex-col gap-2">
        <li v-for="r in store.repos" :key="r.id" class="flex items-center gap-3 rounded-lg border bg-card p-3">
          <FolderGit2 class="size-5 shrink-0 text-muted-foreground" />
          <div class="min-w-0 flex-1">
            <div class="font-mono text-sm">{{ r.name }}</div>
            <div class="truncate font-mono text-xs text-muted-foreground" :title="r.path">{{ r.path }}</div>
          </div>
          <span class="text-xs text-muted-foreground">{{ used(r.id) }} session(s) · {{ tasksOf(r.id) }} tâche(s)</span>
          <Button variant="ghost" size="icon" class="size-8" :disabled="used(r.id) > 0 || !store.isAdmin" :title="!store.isAdmin ? 'Réservé aux administrateurs' : used(r.id) ? 'Utilisé par une session' : 'Retirer'" @click="store.removeRepo(r.id)">
            <Trash2 class="size-4" />
          </Button>
        </li>
      </ul>
    </div>
  </div>
</template>
