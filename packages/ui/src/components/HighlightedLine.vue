<script setup lang="ts">
import type { ThemedToken } from "@/lib/highlight";

defineProps<{ tokens?: ThemedToken[] | null; text: string }>();
</script>

<template>
  <span v-if="tokens"><span v-for="(t, i) in tokens" :key="i" :style="{ color: t.color }" :class="t.fontStyle && t.fontStyle & 1 ? 'italic' : ''">{{ t.content }}</span></span>
  <span v-else>{{ text }}</span>
</template>
