<script setup lang="ts">
import { Bot, ChevronRight, FileText, Globe, Loader2, Pencil, Search, Terminal, Wrench, X } from "@lucide/vue";
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import ToolImages from "./ToolImages.vue";
import { cn } from "@/lib/utils";
import { categoryOf, compactDiff, relativize, toolLabel, type ToolItem } from "@/lib/toolview";

const props = defineProps<{ tool: ToolItem; roots: string[] }>();
const { t } = useI18n();

const cat = computed(() => categoryOf(props.tool));
const label = computed(() => toolLabel(props.tool, props.roots));
const icon = computed(() => ({ read: FileText, edit: Pencil, run: Terminal, search: Search, web: Globe, agent: Bot, other: Wrench })[cat.value]);
const running = computed(() => props.tool.status === "in_progress" || props.tool.status === "pending");
const inputJson = computed(() => (cat.value === "other" && props.tool.input ? JSON.stringify(props.tool.input, null, 2) : ""));
const hasDetails = computed(() => !!(props.tool.children.length || props.tool.diffs.length || props.tool.output || props.tool.images || inputJson.value || (cat.value === "run" && props.tool.input?.command)));
// edits show their diff straight away, like the editor does; the rest opens on demand
const open = ref<boolean | null>(null);
const shown = computed(() => hasDetails.value && (open.value ?? ((cat.value === "edit" && props.tool.diffs.length > 0) || !!props.tool.images)));
const diffs = computed(() => props.tool.diffs.map((d) => ({ path: relativize(d.path, props.roots), rows: compactDiff(d.oldText, d.newText), created: d.oldText === "" })));
const command = computed(() => (cat.value === "run" ? String(props.tool.input?.command ?? "") : ""));
</script>

<template>
  <div class="text-[0.8125rem]">
    <button type="button" :class="cn('flex w-full items-center gap-2 rounded px-1.5 py-0.5 text-left', hasDetails ? 'hover:bg-accent/50' : 'cursor-default')" :aria-expanded="shown" @click="hasDetails && (open = !shown)">
      <ChevronRight :class="cn('size-3 shrink-0 text-muted-foreground transition-transform', shown && 'rotate-90', !hasDetails && 'opacity-0')" />
      <component :is="icon" class="size-3.5 shrink-0 text-muted-foreground" />
      <span v-if="label.verb" class="shrink-0 text-muted-foreground">{{ label.verb }}</span>
      <span class="min-w-0 flex-1 truncate font-mono text-xs" :title="label.target">{{ label.target }}</span>
      <Loader2 v-if="running" class="size-3.5 shrink-0 animate-spin text-muted-foreground" />
      <X v-else-if="tool.status === 'failed'" class="size-3.5 shrink-0 text-red-400" />
    </button>
    <div v-if="shown" class="ml-6 mt-1 mb-1.5 flex flex-col gap-2">
      <div v-for="d in diffs" :key="d.path" class="overflow-hidden rounded-md border bg-card/50 font-mono text-xs">
        <div class="border-b px-2.5 py-1 text-muted-foreground">{{ d.path }}<span v-if="d.created" class="ml-2 text-emerald-400">{{ t("toolRow.newFile") }}</span></div>
        <div class="max-h-72 overflow-auto py-1">
          <template v-for="(r, i) in d.rows" :key="i">
            <div v-if="r.type === 'gap'" class="px-2.5 text-muted-foreground/60">⋯</div>
            <div v-else :class="cn('flex whitespace-pre px-2.5', r.type === 'add' && 'bg-emerald-500/15 text-emerald-200', r.type === 'del' && 'bg-red-500/15 text-red-200')">
              <span class="w-4 shrink-0 select-none text-muted-foreground/70">{{ r.type === "add" ? "+" : r.type === "del" ? "−" : " " }}</span>{{ r.text }}
            </div>
          </template>
        </div>
      </div>
      <div v-if="tool.children.length" class="border-l pl-2"><ToolRow v-for="c in tool.children" :key="c.key" :tool="c" :roots="roots" /></div>
      <pre v-if="command" class="max-h-40 overflow-auto rounded-md border bg-card/50 px-2.5 py-1.5 font-mono text-xs"><span class="select-none text-muted-foreground">$ </span>{{ command }}</pre>
      <pre v-if="inputJson" class="max-h-48 overflow-auto rounded-md border bg-card/50 px-2.5 py-1.5 font-mono text-xs text-muted-foreground">{{ inputJson }}</pre>
      <ToolImages v-if="tool.images && tool.id" :tool-call-id="tool.id" />
      <pre v-if="tool.output && !tool.diffs.length" :class="cn('max-h-64 overflow-auto rounded-md border bg-card/50 px-2.5 py-1.5 font-mono text-xs', tool.status === 'failed' ? 'text-red-300' : 'text-muted-foreground')">{{ tool.output }}</pre>
    </div>
  </div>
</template>
