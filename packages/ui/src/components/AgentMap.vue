<script setup lang="ts">
import { Bot, ChevronRight, X } from "@lucide/vue";
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import ToolRow from "./ToolRow.vue";
import { agentRuns, fmtDuration } from "@/lib/agentmap";
import { choiceName, fmtTokens, optionOf } from "@/lib/sessionmeta";
import { cn } from "@/lib/utils";
import { useMaalem } from "@/stores/maalem";

/** Who is working in this session: the main agent and the subagents it started, with what each one did. */
const store = useMaalem();
const { t } = useI18n();
const open = ref(false);
const root = ref<HTMLElement>();
const shown = ref<string | null>(null);
const tick = ref(Date.now());
let timer: ReturnType<typeof setInterval> | undefined;

const runs = computed(() => agentRuns(store.transcript, tick.value));
const active = computed(() => runs.value.filter((r) => r.status === "running").length);
const roots = computed(() => [store.selected?.cwd ?? "", ...(store.selected?.mounts.map((m) => m.worktree) ?? [])]);
const model = computed(() => {
  const o = optionOf(store.meta, "model");
  return o ? choiceName(o) : undefined;
});
const mainInfo = computed(() => [model.value, store.meta.contextUsed ? t("agentMap.contextTokens", { tokens: fmtTokens(store.meta.contextUsed) }) : ""].filter(Boolean).join(" · "));
const dot = { running: "bg-amber-400 animate-pulse", done: "bg-emerald-500", failed: "bg-red-500" } as const;

const away = (e: MouseEvent) => {
  if (root.value && !root.value.contains(e.target as Node)) open.value = false;
};
watch(open, (o) => {
  if (o) document.addEventListener("mousedown", away);
  else document.removeEventListener("mousedown", away);
});
// the subagents of the whole conversation: opening the list asks for the part a first load left out
watch(open, (o) => o && store.loadEarlier());
// durations of running agents tick while the panel is open
watch([open, active], () => {
  clearInterval(timer);
  tick.value = Date.now();
  if (open.value && active.value) timer = setInterval(() => (tick.value = Date.now()), 1000);
});
onBeforeUnmount(() => {
  document.removeEventListener("mousedown", away);
  clearInterval(timer);
});
</script>

<template>
  <div ref="root" class="relative" @keydown.esc="open = false">
    <button type="button" :class="cn('inline-flex h-6 items-center gap-1.5 rounded px-1.5 text-[0.6875rem] text-muted-foreground hover:bg-accent', open && 'bg-accent')" :title="t('agentMap.title')" :aria-expanded="open" @click="open = !open">
      <span :class="cn('size-1.5 rounded-full', active ? 'animate-pulse bg-amber-400' : runs.length ? 'bg-emerald-500' : 'bg-muted-foreground/50')" />
      {{ t("agentMap.agents") }}<span v-if="runs.length" class="tabular-nums">{{ runs.length }}</span>
    </button>

    <div v-if="open" class="absolute bottom-8 left-0 z-30 max-h-[70vh] w-[22rem] max-w-[85vw] overflow-y-auto rounded-xl border bg-popover p-3 text-popover-foreground shadow-xl">
      <div class="flex items-center justify-between">
        <h4 class="text-sm font-medium">{{ t("agentMap.title") }}</h4>
        <button type="button" class="grid size-6 place-items-center rounded hover:bg-accent" :aria-label="t('common.close')" @click="open = false"><X class="size-3.5" /></button>
      </div>
      <p class="mb-2 mt-0.5 text-xs text-muted-foreground">{{ t("agentMap.count", { count: runs.length + 1 }) }}<template v-if="active"> · {{ t("agentMap.running", { count: active }) }}</template></p>

      <div class="rounded-lg border px-3 py-2">
        <div class="flex items-center gap-2 text-[0.8125rem]"><span :class="cn('size-1.5 rounded-full', store.selected?.state === 'working' ? 'animate-pulse bg-amber-400' : 'bg-emerald-500')" /><span class="min-w-0 flex-1 truncate font-medium">{{ store.selected?.title ?? t("agentMap.session") }}</span></div>
        <p class="mt-0.5 pl-3.5 text-[0.6875rem] text-muted-foreground">{{ t("agentMap.main") }}<template v-if="mainInfo"> · {{ mainInfo }}</template></p>
      </div>

      <div v-if="runs.length" class="ml-3 mt-1 border-l pl-3">
        <div v-for="r in runs" :key="r.key" class="py-1">
          <button type="button" class="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-accent" @click="shown = shown === r.key ? null : r.key">
            <span :class="cn('size-1.5 shrink-0 rounded-full', dot[r.status])" />
            <span class="min-w-0 flex-1">
              <span class="block truncate text-[0.8125rem] leading-4">{{ r.title }}</span>
              <span class="block text-[0.6875rem] text-muted-foreground">{{ t(`agentMap.status.${r.status}`) }}<template v-if="r.type"> · {{ r.type }}</template><template v-if="r.calls"> · {{ t("agentMap.calls", { count: r.calls }) }}</template></span>
            </span>
            <span v-if="r.seconds !== undefined" class="shrink-0 text-[0.6875rem] tabular-nums text-muted-foreground">{{ fmtDuration(r.seconds) }}</span>
            <ChevronRight :class="cn('size-3.5 shrink-0 text-muted-foreground transition-transform', shown === r.key && 'rotate-90')" />
          </button>
          <div v-if="shown === r.key" class="ml-3 mt-1 flex flex-col gap-1 border-l pl-2">
            <p v-if="r.tool.input?.prompt" class="line-clamp-6 whitespace-pre-wrap px-1.5 text-[0.6875rem] text-muted-foreground">{{ r.tool.input.prompt }}</p>
            <ToolRow v-for="c in r.tool.children" :key="c.key" :tool="c" :roots="roots" />
            <p v-if="r.tool.output" class="max-h-40 overflow-auto whitespace-pre-wrap rounded-md border bg-card/50 px-2 py-1.5 text-xs">{{ r.tool.output }}</p>
          </div>
        </div>
      </div>
      <p v-else class="mt-2 flex items-center gap-1.5 px-1 text-xs text-muted-foreground"><Bot class="size-3.5" />{{ t("agentMap.none") }}</p>
    </div>
  </div>
</template>
