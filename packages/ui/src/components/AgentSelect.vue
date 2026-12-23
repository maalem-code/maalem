<script setup lang="ts">
import { Check, ChevronDown } from "@lucide/vue";
import { onBeforeUnmount, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import AgentIcon from "./AgentIcon.vue";

/** A choice of agent, with each agent's icon (a native `<select>` cannot show images). `empty` adds a first, id-less choice ("" = default). */
interface Choice { id: string; label: string; available?: boolean; reason?: string }
const props = defineProps<{ modelValue: string; agents: Choice[]; empty?: string; title?: string }>();
const emit = defineEmits<{ "update:modelValue": [value: string] }>();
const { t } = useI18n();
const open = ref(false);
const root = ref<HTMLElement>();
const current = () => props.agents.find((a) => a.id === props.modelValue);
const away = (e: MouseEvent) => {
  if (root.value && !root.value.contains(e.target as Node)) open.value = false;
};
watch(open, (o) => (o ? document.addEventListener("mousedown", away) : document.removeEventListener("mousedown", away)));
onBeforeUnmount(() => document.removeEventListener("mousedown", away));
function pick(id: string) {
  open.value = false;
  if (id !== props.modelValue) emit("update:modelValue", id);
}
</script>

<template>
  <div ref="root" class="relative h-8 min-w-0" @keydown.esc="open && ($event.preventDefault(), (open = false))">
    <button type="button" :title="title" :aria-label="title ?? t('agentSelect.label')" aria-haspopup="listbox" :aria-expanded="open" class="flex h-full min-h-7 w-full items-center gap-1.5 rounded-md border bg-background px-2 text-xs" @click="open = !open">
      <AgentIcon v-if="current()" :agent="current()!.id" />
      <span class="min-w-0 flex-1 truncate text-left">{{ current()?.label ?? empty ?? modelValue }}</span>
      <ChevronDown class="size-3 shrink-0 opacity-60" />
    </button>
    <div v-if="open" class="absolute left-0 top-9 z-30 min-w-full max-w-80 rounded-lg border bg-popover p-1 text-popover-foreground shadow-xl" role="listbox">
      <button v-if="empty !== undefined" type="button" role="option" :aria-selected="modelValue === ''" class="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs hover:bg-accent" @click="pick('')">
        <span class="size-3.5 shrink-0" /><span class="flex-1 truncate">{{ empty }}</span><Check v-if="modelValue === ''" class="size-3.5 shrink-0" />
      </button>
      <button
        v-for="a in agents"
        :key="a.id"
        type="button"
        role="option"
        :aria-selected="a.id === modelValue"
        :disabled="a.available === false"
        :title="a.reason"
        class="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
        @click="pick(a.id)"
      >
        <AgentIcon :agent="a.id" /><span class="flex-1 truncate">{{ a.label }}<span v-if="a.available === false" class="text-muted-foreground"> {{ t("agentSelect.unavailable") }}</span></span><Check v-if="a.id === modelValue" class="size-3.5 shrink-0" />
      </button>
    </div>
  </div>
</template>
