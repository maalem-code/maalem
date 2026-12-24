<script setup lang="ts">
import type { SessionEvent } from "@maalem/protocol";
import { computed, nextTick, onActivated, onMounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { formatTag } from "@/i18n";
import { ago } from "@/lib/sessionmeta";
import { groupTools } from "@/lib/toolview";
import { buildTranscript } from "@/lib/transcript";
import { tailStart } from "@/lib/transcripttail";
import Markdown from "./Markdown.vue";
import ToolGroup from "./ToolGroup.vue";

/** A conversation to read, nothing to answer: a session kept outside Maalem, followed while its agent works. */
const props = defineProps<{ events: SessionEvent[]; roots: string[]; live: boolean }>();
const { t } = useI18n();
const all = computed(() => groupTools(buildTranscript(props.events)));
const turns = ref(6); // a long conversation is drawn from its last turns, more on request
const tail = computed(() => tailStart(all.value, turns.value));
const blocks = computed(() => all.value.slice(tail.value.start));

const box = ref<HTMLElement>();
const pinned = ref(true); // follow the agent unless the reader scrolled up
const onScroll = () => { const el = box.value; if (el?.clientHeight) pinned.value = el.scrollHeight - el.scrollTop - el.clientHeight < 80; };
async function toEnd() {
  await nextTick();
  if (box.value) box.value.scrollTop = box.value.scrollHeight;
}
async function more(everything: boolean) {
  const el = box.value;
  const below = el ? el.scrollHeight - el.scrollTop : 0;
  pinned.value = false;
  turns.value = everything ? Number.MAX_SAFE_INTEGER : turns.value + 10;
  await nextTick();
  if (el) el.scrollTop = el.scrollHeight - below;
}
watch(() => props.events.length, () => pinned.value && toEnd());
onMounted(toEnd);
onActivated(() => pinned.value && toEnd());
</script>

<template>
  <div ref="box" class="h-full overflow-y-auto px-4 py-3" @scroll.passive="onScroll">
    <div class="mx-auto flex max-w-3xl flex-col gap-2.5">
      <div v-if="tail.hiddenTurns" class="flex items-center justify-center gap-2 text-xs text-muted-foreground">
        <span>{{ t("transcriptView.hiddenTurns", { count: tail.hiddenTurns }) }}</span>
        <button type="button" class="rounded border px-2 py-0.5 hover:bg-accent" @click="more(false)">{{ t("transcriptView.showMore") }}</button>
        <button type="button" class="rounded border px-2 py-0.5 hover:bg-accent" @click="more(true)">{{ t("transcriptView.showAll") }}</button>
      </div>
      <template v-for="(b, i) in blocks" :key="b.kind === 'item' ? b.item.key : b.key">
        <ToolGroup v-if="b.kind === 'tools'" :tools="b.tools" :roots="roots" :live="live && i === blocks.length - 1" />
        <div v-else-if="b.item.kind === 'user'" class="max-w-[85%] self-end whitespace-pre-wrap break-words rounded-xl bg-muted px-3 py-1.5 text-[0.8125rem] leading-relaxed">{{ b.item.text }}</div>
        <div v-else-if="b.item.kind === 'agent'">
          <Markdown :text="b.item.text" />
          <p v-if="ago(b.item.ts)" class="mt-0.5 text-[0.6875rem] text-muted-foreground/70" :title="new Date(b.item.ts).toLocaleString(formatTag)">{{ ago(b.item.ts) }}</p>
        </div>
      </template>
    </div>
  </div>
</template>
