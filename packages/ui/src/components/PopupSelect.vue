<script setup lang="ts">
import { Check, ChevronDown } from "@lucide/vue";
import { onBeforeUnmount, ref, watch, type Component } from "vue";
import { cn } from "@/lib/utils";

export interface PopupItem {
  value: string;
  label: string;
  description?: string;
  icon?: Component;
}
/** A compact trigger that opens a menu above it: one row per choice, with icon, description and a tick on the current one. */
const props = defineProps<{ modelValue: string; items: PopupItem[]; title: string; hint?: string; disabled?: boolean; icon?: Component; class?: string; align?: "left" | "right" }>();
const emit = defineEmits<{ "update:modelValue": [value: string] }>();
const open = ref(false);
const root = ref<HTMLElement>();
const current = () => props.items.find((i) => i.value === props.modelValue);

const away = (e: MouseEvent) => {
  if (root.value && !root.value.contains(e.target as Node)) open.value = false;
};
watch(open, (o) => (o ? document.addEventListener("mousedown", away) : document.removeEventListener("mousedown", away)));
onBeforeUnmount(() => document.removeEventListener("mousedown", away));
function pick(v: string) {
  open.value = false;
  if (v !== props.modelValue) emit("update:modelValue", v);
}
</script>

<template>
  <div ref="root" class="relative" @keydown.esc="open = false">
    <button
      type="button"
      :disabled="disabled"
      :title="title"
      :aria-label="title"
      :aria-expanded="open"
      :class="cn('inline-flex h-6 items-center gap-1 rounded px-1.5 text-[0.6875rem] hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50', open && 'bg-accent', props.class)"
      @click="open = !open"
    >
      <component :is="icon ?? current()?.icon" v-if="icon ?? current()?.icon" class="size-3" />
      <span class="truncate">{{ current()?.label ?? modelValue }}</span>
      <ChevronDown class="size-2.5 shrink-0 opacity-60" />
    </button>
    <div v-if="open" :class="cn('absolute bottom-8 z-30 w-72 rounded-xl border bg-popover p-1.5 text-popover-foreground shadow-xl', align === 'right' ? 'right-0' : 'left-0')" role="listbox">
      <div class="flex items-center justify-between px-2.5 pb-1 pt-1 text-[0.6875rem] text-muted-foreground">
        <span>{{ title }}</span>
        <span v-if="hint">{{ hint }}</span>
      </div>
      <button v-for="i in items" :key="i.value" type="button" role="option" :aria-selected="i.value === modelValue" class="flex w-full items-start gap-2.5 rounded-lg px-2.5 py-1.5 text-left hover:bg-accent" @click="pick(i.value)">
        <component :is="i.icon" v-if="i.icon" class="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <span class="min-w-0 flex-1">
          <span class="block text-[0.8125rem] leading-5">{{ i.label }}</span>
          <span v-if="i.description" class="block text-[0.6875rem] leading-4 text-muted-foreground">{{ i.description }}</span>
        </span>
        <Check v-if="i.value === modelValue" class="mt-1 size-3.5 shrink-0" />
      </button>
    </div>
  </div>
</template>
