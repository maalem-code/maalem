<script setup lang="ts">
import { ChevronRight, Loader2, X } from "@lucide/vue";
import { computed, ref } from "vue";
import ToolRow from "./ToolRow.vue";
import { cn } from "@/lib/utils";
import { groupSummary, type ToolItem } from "@/lib/toolview";

const props = defineProps<{ tools: ToolItem[]; roots: string[]; live: boolean }>();
const running = computed(() => props.tools.some((t) => t.status === "in_progress" || t.status === "pending"));
const failed = computed(() => props.tools.filter((t) => t.status === "failed").length);
// open while the agent is on it (or something failed); the reader's own choice wins afterwards
const choice = ref<boolean | null>(null);
const open = computed(() => choice.value ?? (props.live && running.value || failed.value > 0));
</script>

<template>
  <ToolRow v-if="tools.length === 1" :tool="tools[0]!" :roots="roots" />
  <div v-else>
    <button type="button" class="flex w-full items-center gap-2 rounded px-1.5 py-0.5 text-left text-[0.8125rem] text-muted-foreground hover:bg-accent/50" :aria-expanded="open" @click="choice = !open">
      <ChevronRight :class="cn('size-3 shrink-0 transition-transform', open && 'rotate-90')" />
      <span class="min-w-0 flex-1 truncate">{{ groupSummary(tools) }}</span>
      <Loader2 v-if="running && live" class="size-3.5 shrink-0 animate-spin" />
      <span v-else-if="failed" class="flex shrink-0 items-center gap-1 text-red-400"><X class="size-3.5" />{{ failed }}</span>
    </button>
    <div v-if="open" class="ml-2.5 border-l pl-2">
      <ToolRow v-for="t in tools" :key="t.key" :tool="t" :roots="roots" />
    </div>
  </div>
</template>
