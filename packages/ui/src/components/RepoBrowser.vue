<script setup lang="ts">
import { ArrowLeft, FolderGit2 } from "@lucide/vue";
import { computed } from "vue";
import FileExplorer from "./FileExplorer.vue";
import FileViewer from "./FileViewer.vue";
import { Button } from "@/components/ui/button";
import { useMaalem } from "@/stores/maalem";

const props = defineProps<{ id: string }>();
const store = useMaalem();
const repo = computed(() => store.repos.find((r) => r.id === props.id));
const listing = computed(() => store.repoFiles[props.id]);
const file = computed(() => store.repoCurrent(props.id));
const badge = computed(() => {
  const c = file.value ? listing.value?.changed[file.value.path] : undefined;
  return c ? (c === "A" ? "non commité (nouveau)" : "modifié, non commité") : undefined;
});
</script>

<template>
  <div class="flex h-full min-h-0 flex-col">
    <header class="flex items-center gap-3 border-b px-4 py-2">
      <Button size="sm" variant="ghost" @click="store.showWorkspace()"><ArrowLeft class="size-4" /> Workspace</Button>
      <FolderGit2 class="size-4 text-muted-foreground" />
      <span class="font-mono text-sm">{{ repo?.name ?? "?" }}</span>
      <span class="min-w-0 truncate font-mono text-xs text-muted-foreground" :title="repo?.path">{{ repo?.path }}</span>
      <span class="ml-auto shrink-0 text-xs text-muted-foreground">checkout actuel du dépôt, lecture seule</span>
    </header>
    <p v-if="!listing" class="p-6 text-sm text-muted-foreground">Lecture du dépôt…</p>
    <p v-else-if="!listing.files.length" class="p-6 text-sm text-muted-foreground">Ce dépôt ne contient aucun fichier suivi ni non suivi (dépôt vide ?). Ajoutez-y des fichiers puis rafraîchissez.</p>
    <div v-if="listing" class="flex min-h-0 flex-1">
      <FileExplorer :paths="listing.files" :changed="listing.changed" :current="file?.path" :scope="`repo:${id}`" @open="(p) => store.openRepoFile(id, p)" @refresh="store.refreshRepo(id)" />
      <FileViewer :file="file" :badge="badge" />
    </div>
  </div>
</template>
