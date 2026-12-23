<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import HighlightedLine from "./HighlightedLine.vue";
import { resolveLang, tokenize, type ThemedToken } from "@/lib/highlight";

const { t } = useI18n();
const props = defineProps<{ file: { path: string; content?: string; truncated?: boolean; binary?: boolean } | null; badge?: string; reveal?: { line: number; n: number } }>();
const root = ref<HTMLElement | null>(null);
const flash = ref(0);
let revealed = 0;
// bring a searched line into view once the file is on screen (it may still be loading)
watch(
  () => (props.file?.content != null ? props.reveal?.n : undefined),
  async (n) => {
    if (!n || n === revealed || !props.reveal) return; // a file read again stays where the person is
    await nextTick();
    const el = root.value?.querySelector<HTMLElement>(`[data-line="${props.reveal.line}"]`);
    if (!el) return;
    revealed = n;
    el.scrollIntoView({ block: "center" });
    flash.value = props.reveal.line;
    setTimeout(() => flash.value === props.reveal?.line && (flash.value = 0), 2500);
  },
  { immediate: true, flush: "post" },
);
const MAX_LINES = 5000;
const lines = computed(() => (props.file?.content ?? "").replace(/\n$/, "").split("\n").slice(0, MAX_LINES));
const tokens = ref<ThemedToken[][] | null>(null);
let version = 0;

watch(
  () => [props.file?.path, props.file?.content] as const,
  async ([path, content]) => {
    const v = ++version;
    tokens.value = null; // plain text first, colours when ready
    if (!path || content == null) return;
    const t = await tokenize(lines.value.join("\n"), resolveLang(path));
    if (v === version) tokens.value = t;
  },
  { immediate: true },
);
</script>

<template>
    <div ref="root" class="min-w-0 flex-1 overflow-auto">
      <p v-if="!file" class="p-6 text-sm text-muted-foreground"><i18n-t keypath="fileViewer.pick" tag="span"><template #slash><kbd class="rounded border px-1">/</kbd></template></i18n-t></p>
      <div v-else>
        <div class="sticky top-0 z-10 flex items-center gap-2 border-b bg-background/95 px-4 py-2 font-mono text-xs backdrop-blur">
          <span class="truncate">{{ file.path }}</span>
          <span v-if="badge" class="shrink-0 rounded bg-amber-500/15 px-1.5 text-[0.625rem] text-amber-300">{{ badge }}</span>
        </div>
        <p v-if="file.content == null" class="p-6 text-sm text-muted-foreground">{{ t("fileViewer.loading") }}</p>
        <p v-else-if="file.binary" class="p-6 text-sm text-muted-foreground">{{ t("fileViewer.binary") }}</p>
        <div v-else class="py-2 font-mono text-xs leading-5">
          <div v-for="(l, i) in lines" :key="i" :data-line="i + 1" :class="['flex min-w-max', flash === i + 1 && 'bg-amber-500/20']">
            <span class="w-14 shrink-0 select-none px-3 text-right text-muted-foreground/60">{{ i + 1 }}</span>
            <span class="whitespace-pre pr-6"><HighlightedLine :tokens="tokens?.[i]" :text="l || ' '" /></span>
          </div>
          <p v-if="file.truncated || (file.content ?? '').split('\n').length > MAX_LINES" class="px-4 py-3 text-muted-foreground">{{ t("fileViewer.truncated") }}</p>
        </div>
      </div>
    </div>
</template>
