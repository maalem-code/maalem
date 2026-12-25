<script setup lang="ts">
import { LoaderCircle } from "@lucide/vue";

defineProps<{ label: string }>();
</script>

<template>
  <div role="status" class="flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground">
    <LoaderCircle class="size-4 animate-spin motion-reduce:animate-none" aria-hidden="true" /> {{ label }}
  </div>
</template>
