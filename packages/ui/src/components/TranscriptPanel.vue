<script setup lang="ts">
import Composer from "./Composer.vue";
import TranscriptView from "./TranscriptView.vue";
import { useMaalem } from "@/stores/maalem";
import { useI18n } from "vue-i18n";

const store = useMaalem();
const { t } = useI18n();
</script>

<template>
  <div v-if="store.selected" class="flex h-full min-h-0 flex-col">
    <div class="min-h-0 flex-1"><TranscriptView /></div>
    <Composer />
  </div>
  <div v-else class="grid h-full place-items-center text-sm text-muted-foreground">{{ t("sessionPanel.empty") }}</div>
</template>
