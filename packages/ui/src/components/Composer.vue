<script setup lang="ts">
import { ArrowUp, Square } from "@lucide/vue";
import { computed, nextTick, onMounted, ref, watch } from "vue";
import AgentMap from "./AgentMap.vue";
import SessionOptions from "./SessionOptions.vue";
import UsageChip from "./UsageChip.vue";
import { cn } from "@/lib/utils";
import { useMaalem } from "@/stores/maalem";

const store = useMaalem();
const text = ref("");
const area = ref<HTMLTextAreaElement>();
const modes = ref<InstanceType<typeof SessionOptions>>();
const busy = computed(() => store.selected?.state === "working" || store.selected?.state === "waiting-approval");

const placeholder = computed(() => {
  if (busy.value) return "L’agent travaille…";
  if (suggestion.value) return suggestion.value;
  if (store.selected?.resumable) return "Envoyer un message reprend la session…";
  return "Demandez quelque chose à l’agent…";
});

// what the agent predicts the user will say: shown as a ghost, Tab takes it
const suggestion = computed(() => (busy.value ? undefined : store.meta.suggestion));
function acceptSuggestion(e: KeyboardEvent) {
  if (text.value || !suggestion.value) return; // otherwise Tab keeps its usual job
  e.preventDefault();
  text.value = suggestion.value;
}

// grows with its content, up to about ten lines
function fit() {
  const el = area.value;
  if (!el) return;
  el.style.height = "auto";
  el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
}
watch(text, () => nextTick(fit));
onMounted(fit);

function submit() {
  const t = text.value.trim();
  if (!t || busy.value || !store.selected) return;
  store.prompt(t);
  text.value = "";
}
</script>

<template>
  <div class="px-3 pb-2 pt-1">
    <div class="mx-auto max-w-3xl rounded-xl border bg-card/60 px-2 pb-1 pt-1.5 focus-within:ring-1 focus-within:ring-ring">
      <textarea
        ref="area"
        v-model="text"
        rows="1"
        class="block max-h-56 w-full resize-none bg-transparent px-1.5 py-0.5 text-[13px] leading-5 outline-none placeholder:text-muted-foreground disabled:opacity-50"
        :placeholder="placeholder"
        :disabled="!store.selected"
        @keydown.enter.exact.prevent="submit"
        @keydown.tab.exact="acceptSuggestion"
        @keydown.tab.shift.prevent="modes?.cycleMode()"
      />
      <div class="flex items-center gap-0.5">
        <kbd v-if="suggestion && !text" class="mr-1 rounded border px-1 text-[10px] leading-4 text-muted-foreground">Tab ↹ pour accepter</kbd>
        <SessionOptions v-if="store.selected" part="left" />
        <AgentMap v-if="store.selected" />
        <div class="ml-auto flex items-center gap-0.5">
          <SessionOptions v-if="store.selected" ref="modes" part="right" />
          <UsageChip v-if="store.selected" />
          <button
            v-if="busy"
            type="button"
            class="ml-1 grid size-6 place-items-center rounded-md bg-foreground text-background hover:opacity-90"
            title="Interrompre l'agent"
            aria-label="Interrompre"
            @click="store.cancel()"
          >
            <Square class="size-3 fill-current" />
          </button>
          <button
            v-else
            type="button"
            :class="cn('ml-1 grid size-6 place-items-center rounded-md bg-primary text-primary-foreground transition-opacity', !text.trim() && 'opacity-40')"
            :disabled="!text.trim()"
            title="Envoyer (Entrée)"
            aria-label="Envoyer"
            @click="submit"
          >
            <ArrowUp class="size-3.5" />
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
