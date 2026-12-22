<script setup lang="ts">
import { ChevronDown } from "@lucide/vue";
import { computed } from "vue";
import { cn } from "@/lib/utils";

/** A borderless select that is as wide as what it shows: a native <select> laid transparently over its own label. */
const props = defineProps<{ modelValue: string; options: { value: string; label: string }[]; title?: string; disabled?: boolean; class?: string }>();
const emit = defineEmits<{ "update:modelValue": [value: string] }>();
const shown = computed(() => props.options.find((o) => o.value === props.modelValue)?.label ?? props.modelValue);
</script>

<template>
  <label :class="cn('relative inline-flex h-6 items-center gap-0.5 rounded px-1.5 text-[0.6875rem] hover:bg-accent', disabled ? 'opacity-50' : 'cursor-pointer', props.class)" :title="title">
    <slot name="icon" />
    <span class="truncate">{{ shown }}</span>
    <ChevronDown class="size-2.5 shrink-0 opacity-60" />
    <select class="absolute inset-0 size-full cursor-pointer opacity-0 disabled:cursor-not-allowed" :aria-label="title" :value="modelValue" :disabled="disabled" @change="emit('update:modelValue', ($event.target as HTMLSelectElement).value)">
      <option v-for="o in options" :key="o.value" :value="o.value">{{ o.label }}</option>
    </select>
  </label>
</template>
