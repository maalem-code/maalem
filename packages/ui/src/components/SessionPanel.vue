<script setup lang="ts">
import { LoaderCircle, Plus } from "@lucide/vue";
import { onActivated, onDeactivated, ref, watch } from "vue";
import DiffView from "./DiffView.vue";
import PreviewView from "./PreviewView.vue";
import TranscriptPanel from "./TranscriptPanel.vue";
import { Button } from "@/components/ui/button";
import type { Panel } from "@/lib/editorlayout";
import { askNewSession } from "@/lib/newsession";
import { useMaalem } from "@/stores/maalem";
import { useI18n } from "vue-i18n";

/** One of the three views of the selected session. Kept alive by its group, hence the activation hooks. */
const props = defineProps<{ panel: Panel }>();
const store = useMaalem();
const { t } = useI18n();
const shown = ref(true);
onActivated(() => (shown.value = true));
onDeactivated(() => (shown.value = false));
// the Review follows the agent: refresh when it comes into view and whenever the session changes
watch(
  () => [shown.value, store.selectedId] as const,
  ([v]) => {
    if (!v) return;
    if (props.panel === "review") store.refreshDiff();
  },
  { immediate: true },
);
</script>

<template>
  <div v-if="!store.selected" class="grid h-full place-items-center text-sm text-muted-foreground">
    <p v-if="store.creating" role="status" class="flex items-center gap-2"><LoaderCircle class="size-4 animate-spin motion-reduce:animate-none" /> {{ t("sessionPicker.starting") }}</p>
    <div v-else class="grid justify-items-center gap-3">
      <p>{{ t("sessionPanel.empty") }}</p>
      <Button size="sm" @click="askNewSession"><Plus class="size-4" /> {{ t("sessionPicker.newSession") }}</Button>
    </div>
  </div>
  <TranscriptPanel v-else-if="panel === 'transcript'" />
  <DiffView v-else-if="panel === 'review'" />
  <PreviewView v-else :key="store.selectedId ?? undefined" />
</template>
