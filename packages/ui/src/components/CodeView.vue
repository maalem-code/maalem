<script setup lang="ts">
import { computed } from "vue";
import FileExplorer from "./FileExplorer.vue";
import FileViewer from "./FileViewer.vue";
import { useMaalem } from "@/stores/maalem";

const store = useMaalem();
const sid = computed(() => store.selectedId ?? "");
const file = computed(() => store.currentFile);
const badge = computed(() => {
  const c = file.value ? store.changedFiles[sid.value]?.[file.value.path] : undefined;
  return c ? `${c === "A" ? "ajouté" : "modifié"} dans cette session · onglet Review pour le diff` : undefined;
});
</script>

<template>
  <div class="flex h-full min-h-0">
    <FileExplorer :paths="store.files[sid] ?? []" :changed="store.changedFiles[sid] ?? {}" :current="file?.path" :scope="sid" @open="store.openFile" @refresh="store.loadFiles()" />
    <FileViewer :file="file" :badge="badge" />
  </div>
</template>
