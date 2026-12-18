<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { useI18n } from "vue-i18n";
import { elapsed, glyphAt, verbAt } from "@/lib/working";

/** "Travail en cours" in the manner of Claude Code: breathing glyph, a verb that changes, time spent since the prompt. */
const props = defineProps<{ since?: number; waiting?: boolean }>();
const { t } = useI18n();
const start = computed(() => props.since ?? mountedAt);
const mountedAt = Date.now();
const now = ref(Date.now());
const frame = ref(0);
const still = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
let tick: ReturnType<typeof setInterval>;
let anim: ReturnType<typeof setInterval> | undefined;
onMounted(() => {
  tick = setInterval(() => (now.value = Date.now()), 1000);
  if (!still) anim = setInterval(() => frame.value++, 140);
});
onBeforeUnmount(() => {
  clearInterval(tick);
  clearInterval(anim);
});
const glyph = computed(() => (still ? "✻" : glyphAt(frame.value)));
const verb = computed(() => verbAt(start.value, now.value));
</script>

<template>
  <div class="flex items-baseline gap-2 text-sm text-muted-foreground" role="status">
    <span class="sr-only">{{ t(waiting ? "working.waiting" : "working.working") }}</span>
    <span aria-hidden="true" class="inline-block w-4 text-center text-base leading-none text-amber-400">{{ glyph }}</span>
    <span aria-hidden="true" class="text-amber-300/90">{{ verb }}…</span>
    <span aria-hidden="true" class="text-xs tabular-nums text-muted-foreground/70">({{ elapsed(now - start) }})</span>
  </div>
</template>
