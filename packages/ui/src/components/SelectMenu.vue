<script setup lang="ts">
import { Check, ChevronDown } from "@lucide/vue";
import { computed } from "vue";
import { openMenuUnder } from "@/lib/contextmenu";
import { cn } from "@/lib/utils";

/** One choice among a few, with the app's own menu: the system's looks like another app, and its arrow sticks to the edge. */
const props = defineProps<{ modelValue: string; options: { value: string; label: string; hint?: string }[]; label?: string; placeholder?: string; disabled?: boolean; class?: string }>();
const emit = defineEmits<{ "update:modelValue": [value: string] }>();
const shown = computed(() => props.options.find((o) => o.value === props.modelValue)?.label ?? props.placeholder ?? props.modelValue);
const open = (e: MouseEvent) =>
  openMenuUnder(e, props.options.map((o) => ({ label: o.label, ...(o.hint ? { hint: o.hint } : {}), ...(o.value === props.modelValue ? { icon: Check } : {}), action: () => { if (o.value !== props.modelValue) emit("update:modelValue", o.value); } })));
</script>

<template>
  <button type="button" :disabled="disabled || !options.length" :title="label" :aria-label="label ? `${label}: ${shown}` : undefined" aria-haspopup="menu" :class="cn('inline-flex h-8 min-w-0 items-center gap-2 rounded-md border bg-background pl-2.5 pr-2 text-left text-xs hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50', props.class)" @click.stop.prevent="open">
    <span class="min-w-0 flex-1 truncate">{{ shown }}</span>
    <ChevronDown class="size-3.5 shrink-0 text-muted-foreground" />
  </button>
</template>
