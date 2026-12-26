<script setup lang="ts">
import { LoaderCircle } from "@lucide/vue";

/** `progress` (0 to 1) draws a bar under the label, when how much is left is known. */
defineProps<{ label: string; progress?: number }>();
</script>

<template>
  <div role="status" class="flex flex-col items-center justify-center gap-3 py-8 text-sm text-muted-foreground">
    <div class="flex items-center gap-2"><LoaderCircle class="size-4 shrink-0 animate-spin motion-reduce:animate-none" aria-hidden="true" /> {{ label }}</div>
    <div v-if="progress !== undefined" role="progressbar" aria-valuemin="0" aria-valuemax="100" :aria-valuenow="Math.floor(progress * 100)" class="flex w-56 max-w-full items-center gap-2">
      <div class="h-1 flex-1 overflow-hidden rounded-full bg-muted"><div class="h-full bg-primary" :style="{ width: `${progress * 100}%` }" /></div>
      <span class="w-9 text-right text-xs tabular-nums">{{ Math.floor(progress * 100) }} %</span>
    </div>
  </div>
</template>
