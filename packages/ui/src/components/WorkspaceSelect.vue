<script setup lang="ts">
import { AppWindow, ChevronDown, Ellipsis, FolderGit2, Plus } from "@lucide/vue";
import { ref } from "vue";
import { openMenu } from "@/lib/contextmenu";
import { useMaalem } from "@/stores/maalem";
import { useI18n } from "vue-i18n";

/** The workspace of this window: a selector, and what one can do with it in a menu, in words. */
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
  openMenu(e, [
    store.workspace && { label: t("explorer.manageRepos"), icon: FolderGit2, action: () => store.showWorkspace() },
    store.workspace && { label: t("workspaceSelect.openInWindow"), icon: AppWindow, action: () => store.openWorkspaceWindow(store.workspace!.id) },
    { separator: true },
    store.isAdmin && { label: t("workspaceSelect.new"), icon: Plus, action: () => (creatingWorkspace.value = true) },
  ]);
</script>

<template>
  <div v-if="store.workspaces.length" class="border-b px-3 py-2">
    <div class="flex items-center gap-1">
      <div class="relative min-w-0 flex-1">
        <!-- the system's own arrow sticks to the edge: ours has the same margin as the name -->
        <select
          class="h-8 w-full appearance-none truncate rounded-md border bg-background pl-2.5 pr-8 text-[0.8125rem] font-medium"
          :value="store.workspace?.id"
          :title="t('workspaceSelect.label')"
          :aria-label="t('workspaceSelect.label')"
          @change="store.openWorkspace(($event.target as HTMLSelectElement).value)"
        >
          <option v-for="w in store.workspaces" :key="w.id" :value="w.id">{{ w.name }}</option>
        </select>
        <ChevronDown class="pointer-events-none absolute right-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
      </div>
      <button type="button" class="grid size-8 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground" :title="t('workspaceSelect.actions')" :aria-label="t('workspaceSelect.actions')" aria-haspopup="menu" @click="menu"><Ellipsis class="size-4" /></button>
    </div>
    <form v-if="creatingWorkspace" class="pt-1.5" @submit.prevent="addWorkspace">
      <input v-model="newWorkspace" autofocus :placeholder="t('workspaceSelect.namePlaceholder')" class="h-7 w-full rounded-md border bg-background px-2 text-xs" @keydown.esc.prevent="creatingWorkspace = false" />
    </form>
  </div>
</template>
