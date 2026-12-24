<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import type { DiffFile, DiffLine } from "@/lib/diff";
import { changedParts, diffRows, TAB, unfoldGap, type DiffRow, type Unfolded } from "@/lib/diffrows";
import { resolveLang, tokenize, type ThemedToken } from "@/lib/highlight";
import { cn } from "@/lib/utils";
import HighlightedLine from "./HighlightedLine.vue";

/**
 * A file with only what changed in it, drawn like any open file: one column of numbers, a coloured edge on what is new, the word that
 * changed a little stronger. What did not change is folded and opens on a click. `content` is the file as it is now: given from the
 * start it opens at once, else `need` asks for it. Slots: `gutter` (beside the number) and `after` (under a changed line).
 */
const props = defineProps<{ file: DiffFile; content?: string; tokens?: (ThemedToken[] | null)[]; all?: boolean }>();
const emit = defineEmits<{ need: [] }>();
const { t } = useI18n();
const unfolded = ref<Unfolded>({});
watch(() => props.file.path, () => (unfolded.value = {}));
const lines = computed(() => props.content?.split("\n"));
const rows = computed(() => diffRows(props.file, lines.value, unfolded.value, props.all));
const PAGE = 5000; // a lock file can change by tens of thousands of lines
const limit = ref(PAGE);
const unfold = (r: Extract<DiffRow, { kind: "gap" }>) => { if (r.up || r.down) unfolded.value = { ...unfolded.value, [r.id]: unfoldGap(r, unfolded.value[r.id]) }; };
const marks = computed(() => changedParts(props.file.lines));
const opened = computed(() => props.all || Object.keys(unfolded.value).length > 0);
watch([opened, () => props.content], ([on, content]) => { if (on && content === undefined) emit("need"); }, { immediate: true });
// the unfolded lines take their colours from the whole file, read only then
const whole = ref<ThemedToken[][] | null>(null);
watch([opened, () => props.content], async ([on, content]) => {
  whole.value = null; // the colours carry the text: never the old one
  if (!on || content === undefined) return;
  const x = await tokenize(content, resolveLang(props.file.path));
  if (content === props.content) whole.value = x;
}, { immediate: true });
const tokensOf = (l: DiffLine, at?: number) => (at !== undefined ? props.tokens?.[at] : whole.value?.[l.newNo! - 1]);
const EDGE: Record<string, string> = { add: "border-emerald-500/70 bg-emerald-500/[0.07]", del: "border-red-500/60 bg-red-500/[0.07]" };
// colours alone do not tell an added line from a removed one to everybody
const SIGN: Partial<Record<string, string>> = { add: "+", del: "−" };
const MARK: Record<string, string> = { add: "bg-emerald-500/25", del: "bg-red-500/25" };
const markStyle = (at?: number) => { const m = at === undefined ? undefined : marks.value.get(at); return m ? { left: `${m.from}ch`, width: `${m.width}ch` } : undefined; };
</script>

<template>
  <div class="overflow-x-auto py-1 font-mono text-xs leading-5 [container-type:inline-size]" :style="{ tabSize: TAB }">
    <div class="min-w-max">
      <template v-for="r in rows.length > limit ? rows.slice(0, limit) : rows" :key="r.key">
        <button v-if="r.kind === 'gap'" type="button" :disabled="!r.up && !r.down" class="group/fold flex h-6 w-full items-center text-left text-muted-foreground/50 enabled:hover:text-foreground" :title="r.up || r.down ? t('diffLines.open') : undefined" @click="unfold(r)">
          <span class="w-14 shrink-0 px-3 text-right">⋯</span>
          <span class="sticky left-14 shrink-0 pl-2.5 pr-3 font-sans text-[0.6875rem]">{{ r.count === undefined ? t("diffLines.rest") : t("diffLines.hidden", { count: r.count }, r.count) }}</span>
          <span class="h-px flex-1 bg-border/60" />
        </button>
        <template v-else>
          <div :class="cn('group flex border-l-2 border-transparent', EDGE[r.line.type])">
            <span class="relative -ml-0.5 w-14 shrink-0 select-none px-3 text-right text-muted-foreground/60"><slot v-if="r.at !== undefined" name="gutter" :line="r.line" />{{ r.line.newNo ?? "" }}<span v-if="SIGN[r.line.type]" class="absolute right-0.5 text-muted-foreground/70">{{ SIGN[r.line.type] }}</span></span>
            <span :class="cn('relative whitespace-pre pl-2.5 pr-6', r.line.type === 'del' && 'opacity-60', r.line.type === 'meta' && 'text-muted-foreground')"><span class="relative"><span v-if="markStyle(r.at)" :class="cn('absolute inset-y-0 rounded-sm', MARK[r.line.type])" :style="markStyle(r.at)" /><HighlightedLine class="relative" :tokens="tokensOf(r.line, r.at)" :text="r.line.text || ' '" /></span></span>
          </div>
          <!-- comments are as wide as what is on screen, not as the longest line -->
          <div v-if="r.at !== undefined && $slots.after" class="sticky left-0 w-[100cqw] empty:hidden"><slot name="after" :line="r.line" :at="r.at" /></div>
        </template>
      </template>
    </div>
    <button v-if="rows.length > limit" type="button" class="sticky left-0 m-2 rounded border px-2 py-1 font-sans text-muted-foreground hover:bg-accent hover:text-foreground" @click="limit += PAGE">{{ t("artifacts.more") }}</button>
  </div>
</template>
