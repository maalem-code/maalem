<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import HighlightedLine from "./HighlightedLine.vue";
import Markdown from "./Markdown.vue";
import type { FileLink } from "@/lib/filelink";
import { openImage } from "@/lib/lightbox";
import { tokenize, type ThemedToken } from "@/lib/highlight";

const { t } = useI18n();
const emit = defineEmits<{ file: [link: FileLink] }>();
const props = defineProps<{ file: { path: string; content?: string; truncated?: boolean; binary?: boolean; mime?: string } | null; badge?: string; reveal?: { line: number; n: number } }>();
const root = ref<HTMLElement | null>(null);
const flash = ref(0);
let revealed = 0;
// bring a searched line into view once the file is on screen (it may still be loading)
watch(
  () => (props.file?.content != null ? props.reveal?.n : undefined),
  async (n) => {
    if (!n || n === revealed || !props.reveal) return; // a file read again stays where the person is
    source.value = true;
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
// pictures and PDFs come as data; SVG, HTML and Markdown are text that can also be shown rendered
const data = computed(() => (props.file?.mime && props.file.content ? `data:${props.file.mime};base64,${props.file.content}` : ""));
const rendered = computed(() => (/\.svg$/i.test(props.file?.path ?? "") ? "svg" : /\.html?$/i.test(props.file?.path ?? "") ? "html" : /\.(md|markdown)$/i.test(props.file?.path ?? "") ? "md" : ""));
const source = ref(false);
const svg = computed(() => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(props.file?.content ?? "")}`);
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
    const t = await tokenize(lines.value.join("\n"), path);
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
          <a v-if="data" :href="data" :download="file.path.split('/').pop()" class="ml-auto shrink-0 rounded px-1.5 text-muted-foreground hover:bg-accent">{{ t("artifacts.download") }}</a>
          <button v-if="rendered" type="button" class="ml-auto shrink-0 rounded px-1.5 text-muted-foreground hover:bg-accent" @click="source = !source">{{ source ? t("artifacts.preview") : t("artifacts.source") }}</button>
          <slot />
        </div>
        <p v-if="file.content == null" class="p-6 text-sm text-muted-foreground">{{ t("fileViewer.loading") }}</p>
        <div v-else-if="data" class="p-3">
          <iframe v-if="file.mime === 'application/pdf'" :src="data" class="h-[75dvh] w-full rounded border bg-white" :title="file.path" />
          <button v-else type="button" class="block max-w-full" :title="t('artifacts.enlarge')" @click="openImage(data)"><img :src="data" :alt="file.path" class="max-w-full rounded border" /></button>
        </div>
        <p v-else-if="file.mime" class="p-6 text-sm text-muted-foreground">{{ t("artifacts.tooLarge") }}</p>
        <p v-else-if="file.binary" class="p-6 text-sm text-muted-foreground">{{ t("fileViewer.binary") }}</p>
        <div v-else-if="rendered && !source" class="p-3">
          <img v-if="rendered === 'svg'" :src="svg" :alt="file.path" class="max-w-full rounded border bg-white" />
          <!-- no script, no same origin: a page an agent wrote is only looked at -->
          <iframe v-else-if="rendered === 'html'" :srcdoc="file.content" sandbox="" class="h-[75dvh] w-full rounded border bg-white" :title="file.path" />
          <Markdown v-else :text="file.content" @file="emit('file', $event)" />
        </div>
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
