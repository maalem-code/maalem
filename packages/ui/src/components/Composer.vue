<script setup lang="ts">
import { Send, Square } from "@lucide/vue";
import { computed, ref } from "vue";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useMaalem } from "@/stores/maalem";

const store = useMaalem();
const text = ref("");
const busy = computed(() => store.selected?.state === "working" || store.selected?.state === "waiting-approval");

const placeholder = computed(() => {
  if (busy.value) return "L’agent travaille…";
  if (store.selected?.resumable) return "Session suspendue : envoyer un message la reprend automatiquement";
  return "Message à l’agent (Entrée pour envoyer, Maj+Entrée pour une nouvelle ligne)";
});

function submit() {
  const t = text.value.trim();
  if (!t || busy.value) return;
  store.prompt(t);
  text.value = "";
}
</script>

<template>
  <div class="flex items-end gap-2 border-t bg-card/40 p-3">
    <Textarea
      v-model="text"
      rows="2"
      class="min-h-0 flex-1 resize-none text-sm"
      :placeholder="placeholder"
      :disabled="!store.selected"
      @keydown.enter.exact.prevent="submit"
    />
    <Button :disabled="busy || !text.trim()" @click="submit"><Send class="size-4" /> Envoyer</Button>
    <Button variant="outline" :disabled="!busy" @click="store.cancel()"><Square class="size-4" /> Stop</Button>
  </div>
</template>
