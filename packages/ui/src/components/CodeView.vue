<script setup lang="ts">
import { computed, ref, watch } from "vue";
import FileExplorer from "./FileExplorer.vue";
import HighlightedLine from "./HighlightedLine.vue";
import { resolveLang, tokenize, type ThemedToken } from "@/lib/highlight";
import { useMaalem } from "@/stores/maalem";

const store = useMaalem();
const MAX_LINES = 5000;

const file = computed(() => store.currentFile);
const lines = computed(() => (file.value?.content ?? "").replace(/\n$/, "").split("\n").slice(0, MAX_LINES));
const tokens = ref<ThemedToken[][] | null>(null);
let version = 0;

watch(
  () => [file.value?.path, file.value?.content] as const,
  async ([path, content]) => {
    const v = ++version;
    tokens.value = null; // plain text first, colours when ready
    if (!path || content == null) return;
    const t = await tokenize(lines.value.join("\n"), resolveLang(path));
    if (v === version) tokens.value = t;
  },
  { immediate: true },
);
</script>

<template>
  <div class="flex h-full min-h-0">
    <FileExplorer />

    <div class="min-w-0 flex-1 overflow-auto">
      <p v-if="!file" class="p-6 text-sm text-muted-foreground">Choisissez un fichier à gauche. <kbd class="rounded border px-1">/</kbd> pour chercher, flèches et Entrée pour naviguer.</p>
      <div v-else>
        <div class="sticky top-0 z-10 flex items-center gap-2 border-b bg-background/95 px-4 py-2 font-mono text-xs backdrop-blur">
          <span class="truncate">{{ file.path }}</span>
          <span v-if="store.changedFiles[store.selectedId ?? '']?.[file.path]" class="shrink-0 rounded bg-amber-500/15 px-1.5 text-[10px] text-amber-300">{{ store.changedFiles[store.selectedId ?? ""]![file.path] === "A" ? "ajouté" : "modifié" }} dans cette session · onglet Review pour le diff</span>
        </div>
        <p v-if="file.content == null" class="p-6 text-sm text-muted-foreground">Chargement…</p>
        <p v-else-if="file.binary" class="p-6 text-sm text-muted-foreground">Fichier binaire, non affiché.</p>
        <div v-else class="py-2 font-mono text-xs leading-5">
          <div v-for="(l, i) in lines" :key="i" class="flex min-w-max">
            <span class="w-14 shrink-0 select-none px-3 text-right text-muted-foreground/60">{{ i + 1 }}</span>
            <span class="whitespace-pre pr-6"><HighlightedLine :tokens="tokens?.[i]" :text="l || ' '" /></span>
          </div>
          <p v-if="file.truncated || (file.content ?? '').split('\n').length > MAX_LINES" class="px-4 py-3 text-muted-foreground">… fichier tronqué à l'affichage</p>
        </div>
      </div>
    </div>
  </div>
</template>
