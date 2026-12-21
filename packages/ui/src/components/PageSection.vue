<script setup lang="ts">
// A titled block inside a page: same heading, same hint line, same spacing everywhere.
defineProps<{ title?: string; hint?: string }>();
</script>

<template>
  <section class="flex flex-col gap-2">
    <div v-if="title || $slots.actions" class="flex items-center gap-2">
      <h3 class="text-sm font-medium">{{ title }}</h3>
      <div class="ml-auto flex items-center gap-2"><slot name="actions" /></div>
    </div>
    <p v-if="hint" class="-mt-1 text-xs text-muted-foreground">{{ hint }}</p>
    <slot />
  </section>
</template>
