<script setup lang="ts">
import { ArrowUp, Folder, FolderGit2, Home } from "@lucide/vue";
import { onMounted } from "vue";
import { Button } from "@/components/ui/button";
import { useMaalem } from "@/stores/maalem";
import { useI18n } from "vue-i18n";
import { useBackLayer } from "@/lib/backstack";

const emit = defineEmits<{ pick: [path: string]; close: [] }>();
// it lies over the page: a phone's "back" closes it first
useBackLayer({ order: 20, open: () => true, close: () => emit("close") });
const store = useMaalem();
const { t } = useI18n();
onMounted(() => store.listDirs());
const sep = (p: string) => (p.endsWith("/") ? p : p + "/");
</script>

<template>
  <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" @click.self="emit('close')" @keydown.esc="emit('close')">
    <div class="flex max-h-[80vh] w-full max-w-xl flex-col rounded-lg border bg-background shadow-xl" role="dialog" :aria-label="t('folderPicker.label')">
      <header class="flex items-center gap-2 border-b p-3">
        <Button size="icon" variant="ghost" class="size-8" :title="t('folderPicker.parent')" :disabled="!store.dirListing?.parent" @click="store.listDirs(store.dirListing!.parent!)"><ArrowUp class="size-4" /></Button>
        <Button size="icon" variant="ghost" class="size-8" :title="t('folderPicker.home')" @click="store.listDirs(store.dirListing?.home)"><Home class="size-4" /></Button>
        <span class="min-w-0 flex-1 truncate font-mono text-xs" :title="store.dirListing?.path">{{ store.dirListing?.path ?? "…" }}</span>
      </header>
      <ul class="min-h-40 flex-1 overflow-y-auto p-1">
        <li v-if="store.dirListing && !store.dirListing.entries.length" class="p-4 text-sm text-muted-foreground">{{ t("folderPicker.noSubfolder") }}</li>
        <li v-for="e in store.dirListing?.entries" :key="e.name">
          <button type="button" class="flex w-full items-center gap-2 rounded px-3 py-1.5 text-left font-mono text-sm hover:bg-accent" @click="store.listDirs(sep(store.dirListing!.path) + e.name)">
            <FolderGit2 v-if="e.isRepo" class="size-4 shrink-0 text-emerald-400" />
            <Folder v-else class="size-4 shrink-0 text-muted-foreground" />
            <span class="truncate">{{ e.name }}</span>
            <span v-if="e.isRepo" class="ml-auto shrink-0 rounded bg-emerald-500/15 px-1.5 text-[0.625rem] text-emerald-300">{{ t("folderPicker.gitRepo") }}</span>
          </button>
        </li>
      </ul>
      <footer class="flex items-center gap-2 border-t p-3">
        <span class="min-w-0 flex-1 text-xs text-muted-foreground">
          <template v-if="store.dirListing?.isRepo">{{ t("folderPicker.isRepo") }}</template>
          <template v-else>{{ t("folderPicker.openOrPick") }}</template>
          {{ t("folderPicker.daemonFolders") }}
        </span>
        <Button variant="ghost" size="sm" @click="emit('close')">{{ t("folderPicker.cancel") }}</Button>
        <Button size="sm" :disabled="!store.dirListing?.isRepo" @click="emit('pick', store.dirListing!.path)">{{ t("folderPicker.pick") }}</Button>
      </footer>
    </div>
  </div>
</template>
