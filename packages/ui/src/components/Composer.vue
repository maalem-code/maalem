<script setup lang="ts">
import { ArrowUp, ChevronRight, ChevronsUp, Square, X } from "@lucide/vue";
import { computed, nextTick, onActivated, onMounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import AgentMap from "./AgentMap.vue";
import SessionOptions from "./SessionOptions.vue";
import UsageChip from "./UsageChip.vue";
import { cn } from "@/lib/utils";
import { useMaalem } from "@/stores/maalem";

const store = useMaalem();
const { t } = useI18n();
const text = ref("");
const area = ref<HTMLTextAreaElement>();
const modes = ref<InstanceType<typeof SessionOptions>>();
const busy = computed(() => store.selected?.state === "working" || store.selected?.state === "waiting-approval");

const placeholder = computed(() => {
  if (busy.value) return t("composer.busy");
  if (suggestion.value) return ""; // drawn over the field instead
  if (store.selected?.resumable) return t("composer.resume");
  return t("composer.ask");
});

// what the agent predicts the user will say: shown as a ghost, Tab takes it
const suggestion = computed(() => (busy.value ? undefined : store.meta.suggestion));
function take() {
  if (text.value || !suggestion.value) return false;
  text.value = suggestion.value;
  nextTick(() => {
    fit();
    area.value?.setSelectionRange(text.value.length, text.value.length);
  });
  return true;
}
function acceptSuggestion(e: KeyboardEvent) {
  if (take()) e.preventDefault(); // otherwise Tab keeps its usual job
}
// A touch screen has no Tab key: the grey suggestion ends with a small button that takes it. With a keyboard, "Tab to accept" is enough.
const touch = typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches;
function takeAndFocus() {
  if (take()) area.value?.focus();
}

// grows with its content, up to about ten lines
function fit() {
  const el = area.value;
  if (!el) return;
  el.style.height = "auto";
  if (!el.scrollHeight) return; // made or changed while another tab is shown: nothing to measure, `onActivated` comes back to it
  el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
}
watch(text, () => nextTick(fit));
onMounted(fit);
onActivated(fit);

function submit() {
  const t = text.value.trim();
  if (!t || !store.selected) return; // while the agent works, the daemon queues it
  store.prompt(t);
  text.value = "";
}
</script>

<template>
  <div class="px-3 pb-2 pt-1">
    <ul v-if="store.queue.length" class="mx-auto mb-1 max-w-3xl space-y-0.5" :aria-label="t('composer.queueLabel')">
      <li v-for="(q, i) in store.queue" :key="q.id" class="flex items-center gap-1.5 rounded-lg border border-dashed bg-card/30 px-2 py-1 text-[0.75rem] text-muted-foreground">
        <span class="shrink-0 tabular-nums">{{ i + 1 }}</span>
        <span class="min-w-0 flex-1 truncate text-foreground/80" :title="q.text">{{ q.text }}</span>
        <span v-if="q.by" class="shrink-0">{{ store.userName(q.by) }}</span>
        <button v-if="i > 0" type="button" class="rounded p-0.5 hover:bg-accent" :title="t('composer.moveFirst')" @click="store.moveQueued(q.id, 0)"><ChevronsUp class="size-3.5" /></button>
        <button type="button" class="rounded p-0.5 hover:bg-accent" :title="t('composer.removeFromQueue')" @click="store.cancelQueued(q.id)"><X class="size-3.5" /></button>
      </li>
    </ul>
    <div class="mx-auto max-w-3xl rounded-xl border bg-card/60 px-2 pb-1 pt-1.5 focus-within:ring-1 focus-within:ring-ring">
      <div class="relative">
      <!-- the suggestion is drawn over the empty field; a touch screen gets a button right after the text -->
      <div v-if="suggestion && !text" class="pointer-events-none absolute inset-x-0 top-0 flex items-center gap-1 px-1.5 py-0.5 text-[0.8125rem] leading-5">
        <span class="min-w-0 truncate text-foreground/60">{{ suggestion }}</span>
        <button v-if="touch" type="button" class="pointer-events-auto grid h-6 w-9 shrink-0 place-items-center rounded-full border text-muted-foreground hover:bg-accent hover:text-foreground" :title="t('composer.takeSuggestion')" :aria-label="t('composer.takeSuggestion')" @click="takeAndFocus"><ChevronRight class="size-3.5" /></button>
      </div>
      <textarea
        ref="area"
        v-model="text"
        rows="1"
        class="block max-h-56 w-full resize-none bg-transparent px-1.5 py-0.5 text-[0.8125rem] leading-5 outline-none placeholder:text-muted-foreground disabled:opacity-50"
        :placeholder="placeholder"
        :disabled="!store.selected"
        @keydown.enter.exact.prevent="submit"
        @keydown.tab.exact="acceptSuggestion"
        @keydown.tab.shift.prevent="modes?.cycleMode()"
      />
      </div>
      <div class="flex items-center gap-0.5">
        <kbd v-if="suggestion && !text && !touch" class="mr-1 rounded border px-1 text-[0.625rem] leading-4 text-muted-foreground">{{ t("composer.tabToAccept") }}</kbd>
        <SessionOptions v-if="store.selected" part="left" />
        <AgentMap v-if="store.selected" />
        <div class="ml-auto flex items-center gap-0.5">
          <SessionOptions v-if="store.selected" ref="modes" part="right" />
          <UsageChip v-if="store.selected" />
          <button
            v-if="busy"
            type="button"
            class="ml-1 grid size-6 place-items-center rounded-md bg-foreground text-background hover:opacity-90"
            :title="t('composer.interrupt')"
            :aria-label="t('composer.interrupt')"
            @click="store.cancel()"
          >
            <Square class="size-3 fill-current" />
          </button>
          <button
            type="button"
            :class="cn('ml-1 grid size-6 place-items-center rounded-md bg-primary text-primary-foreground transition-opacity', !text.trim() && 'opacity-40')"
            :disabled="!text.trim()"
            :title="t('composer.send')"
            :aria-label="t('composer.send')"
            @click="submit"
          >
            <ArrowUp class="size-3.5" />
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
