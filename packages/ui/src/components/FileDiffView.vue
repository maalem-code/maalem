<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { parseDiff } from "@/lib/diff";
import { highlightDiffFile, type ThemedToken } from "@/lib/highlight";
import DiffLines from "./DiffLines.vue";

/** The changes of one file, to read; the rest of it unfolds around them. */
const props = defineProps<{ diff: string; content?: string; all?: boolean }>();
const { t } = useI18n();
const file = computed(() => parseDiff(props.diff)[0]);
const tokens = ref<(ThemedToken[] | null)[]>([]);
watch(file, (f) => {
  tokens.value = [];
  if (f) void highlightDiffFile(f).then((x) => { if (file.value === f) tokens.value = x; }).catch(() => {});
}, { immediate: true });
</script>

<template>
  <p v-if="!file?.lines.length" class="p-4 text-sm text-muted-foreground">{{ t("folders.noText") }}</p>
  <DiffLines v-else :file="file" :content="content" :tokens="tokens" :all="all" />
</template>
