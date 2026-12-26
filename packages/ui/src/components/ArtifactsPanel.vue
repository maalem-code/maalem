<script setup lang="ts">
import { FileImage, FileText } from "@lucide/vue";
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import ToolImages from "./ToolImages.vue";
import { Button } from "@/components/ui/button";
import { imageCalls, viewableFiles } from "@/lib/artifacts";
import { useEditor } from "@/stores/editor";
import { useMaalem } from "@/stores/maalem";

/** What the selected session made that can be looked at: its new and changed documents, and the pictures its tools returned. */
const { t } = useI18n();
const store = useMaalem();
const editor = useEditor();
const PAGE = 12;
const shown = ref(PAGE);
watch(
  () => store.selectedId,
  () => {
    shown.value = PAGE;
    store.loadFiles();
  },
  { immediate: true },
);
const files = computed(() => viewableFiles(store.selectedId ? (store.changedFiles[store.selectedId] ?? {}) : {}));
// it lists what the whole conversation produced: opening it asks for the part a first load left out
watch(() => [store.selectedId, store.connected, store.partial[store.selectedId ?? ""]], () => store.loadEarlier(), { immediate: true });
const calls = computed(() => imageCalls(store.transcript).reverse());
const open = (path: string) => store.selectedId && editor.openDocument(store.selectedId, path);
</script>

<template>
  <div class="flex flex-col gap-4 p-3 text-sm">
    <p v-if="!files.length && !calls.length" class="text-muted-foreground">{{ t("artifacts.none") }}</p>
    <section v-if="files.length">
      <h3 class="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{{ t("artifacts.files") }}</h3>
      <button v-for="f in files" :key="f.path" type="button" class="flex min-h-9 w-full items-center gap-2 rounded px-2 text-left hover:bg-accent" @click="open(f.path)">
        <component :is="f.image ? FileImage : FileText" class="size-4 shrink-0 text-muted-foreground" />
        <span class="min-w-0 flex-1 truncate font-mono text-xs">{{ f.path }}</span>
      </button>
    </section>
    <section v-if="calls.length" class="flex flex-col gap-3">
      <h3 class="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{{ t("artifacts.images") }}</h3>
      <div v-for="c in calls.slice(0, shown)" :key="c.id">
        <p class="mb-1 truncate font-mono text-xs text-muted-foreground" :title="c.label">{{ c.label }}</p>
        <ToolImages :tool-call-id="c.id" />
      </div>
      <Button v-if="calls.length > shown" variant="outline" size="sm" class="self-start" @click="shown += PAGE">{{ t("artifacts.more") }}</Button>
    </section>
  </div>
</template>
