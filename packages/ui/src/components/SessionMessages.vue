<script setup lang="ts">
import { MessageSquare } from "@lucide/vue";
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import HandoffCard from "./HandoffCard.vue";
import { useMaalem } from "@/stores/maalem";

/** Messages this session's agent wants to send to another session of the workspace that has no task (the ones of a task are decided in its page). */
const { t } = useI18n();
const store = useMaalem();
const mine = computed(() => store.pendingHandoffs.filter((h) => !h.taskId && h.kind === "message" && h.from === store.selected?.id));
</script>

<template>
  <section v-if="mine.length" class="shrink-0 border-b bg-sky-500/5 px-3 py-2" :aria-label="t('sessionMessages.label')">
    <p class="mb-1.5 flex items-center gap-1.5 text-xs text-sky-300"><MessageSquare class="size-3.5" /> {{ t("sessionMessages.pending", { count: mine.length }, mine.length) }}</p>
    <div class="flex max-h-72 flex-col gap-2 overflow-y-auto"><HandoffCard v-for="h in mine" :key="h.id" :handoff="h" /></div>
  </section>
</template>
