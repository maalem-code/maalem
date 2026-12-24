<script setup lang="ts">
import { computed, watch } from "vue";
import { useI18n } from "vue-i18n";
import { openImage } from "@/lib/lightbox";
import { useMaalem } from "@/stores/maalem";

/** The pictures one tool call returned, fetched from the daemon when this is shown. */
const props = defineProps<{ toolCallId: string }>();
const { t } = useI18n();
const store = useMaalem();
const images = computed(() => store.toolImages[props.toolCallId]);
watch(
  () => props.toolCallId,
  (id) => store.selectedId && !store.toolImages[id] && store.loadToolImages(store.selectedId, id),
  { immediate: true },
);
const src = (i: { mime: string; data: string }) => `data:${i.mime};base64,${i.data}`;
</script>

<template>
  <div class="flex flex-wrap gap-2">
    <p v-if="!images" class="text-xs text-muted-foreground">{{ t("artifacts.loading") }}</p>
    <button v-for="(i, n) in images" :key="n" type="button" class="overflow-hidden rounded-md border bg-card/50" :title="t('artifacts.enlarge')" @click="openImage(src(i))">
      <img :src="src(i)" :alt="t('artifacts.image')" class="max-h-48 max-w-full object-contain" />
    </button>
  </div>
</template>
