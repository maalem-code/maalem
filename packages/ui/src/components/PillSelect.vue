<script setup lang="ts">
import { Check, ChevronDown } from "@lucide/vue";
import { computed } from "vue";
import { openMenuUnder } from "@/lib/contextmenu";
import { cn } from "@/lib/utils";

/** A borderless choice, as wide as what it shows, with the app's own menu (see SelectMenu). */
const props = defineProps<{ modelValue: string; options: { value: string; label: string }[]; title?: string; disabled?: boolean; class?: string }>();
const emit = defineEmits<{ "update:modelValue": [value: string] }>();
const shown = computed(() => props.options.find((o) => o.value === props.modelValue)?.label ?? props.modelValue);
const open = (e: MouseEvent) =>
  openMenuUnder(e, props.options.map((o) => ({ label: o.label, ...(o.value === props.modelValue ? { icon: Check } : {}), action: () => { if (o.value !== props.modelValue) emit("update:modelValue", o.value); } })));
</script>

<template>
  <button type="button" :disabled="disabled" :class="cn('inline-flex h-6 items-center gap-1 rounded px-1.5 text-[0.6875rem] hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50', props.class)" :title="title" :aria-label="title ? `${title}: ${shown}` : undefined" aria-haspopup="menu" @click.stop.prevent="open">
    <slot name="icon" />
    <span class="truncate">{{ shown }}</span>
    <ChevronDown class="size-3 shrink-0 opacity-60" />
  </button>
</template>
