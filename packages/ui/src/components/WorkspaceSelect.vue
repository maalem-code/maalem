<script setup lang="ts">
import { AppWindow, Check, ChevronDown, FolderGit2, Plus } from "@lucide/vue";
import { ref } from "vue";
import { openMenuUnder } from "@/lib/contextmenu";
import { useMaalem } from "@/stores/maalem";
import { useI18n } from "vue-i18n";

/** The workspace of this window, as the title of the panel: its menu changes workspace and holds what one can do with it. */
const store = useMaalem();
const { t } = useI18n();
const newWorkspace = ref("");
const creatingWorkspace = ref(false);
function addWorkspace() {
  if (!newWorkspace.value.trim()) return;
  store.createWorkspace(newWorkspace.value.trim());
  newWorkspace.value = "";
  creatingWorkspace.value = false;
}
const menu = (e: MouseEvent) =>
  openMenuUnder(e, [
    ...store.workspaces.map((w) => ({ label: w.name, ...(w.id === store.workspace?.id ? { icon: Check } : {}), action: () => store.openWorkspace(w.id) })),
    { separator: true },
    store.workspace && { label: t("explorer.manageRepos"), icon: FolderGit2, action: () => store.showWorkspace() },
    store.workspace && { label: t("workspaceSelect.openInWindow"), icon: AppWindow, action: () => store.openWorkspaceWindow(store.workspace!.id) },
    store.isAdmin && { label: t("workspaceSelect.new"), icon: Plus, action: () => (creatingWorkspace.value = true) },
  ]);
</script>

<template>
  <div v-if="store.workspaces.length" class="min-w-0 flex-1">
    <form v-if="creatingWorkspace" @submit.prevent="addWorkspace">
      <input v-model="newWorkspace" @vue:mounted="$event.el.focus()" :placeholder="t('workspaceSelect.namePlaceholder')" class="h-7 w-full rounded-md border bg-background px-2 text-xs" @keydown.esc.prevent="creatingWorkspace = false" @blur="creatingWorkspace = false" />
    </form>
    <button v-else type="button" class="-ml-1.5 flex h-7 max-w-full items-center gap-1.5 rounded-md px-1.5 text-sm font-semibold hover:bg-accent" :title="t('workspaceSelect.label')" :aria-label="`${t('workspaceSelect.label')}: ${store.workspace?.name ?? ''}`" aria-haspopup="menu" @click="menu">
      <span class="truncate">{{ store.workspace?.name ?? t("workspaceSelect.label") }}</span>
      <ChevronDown class="size-3.5 shrink-0 text-muted-foreground" />
    </button>
  </div>
</template>
