<script setup lang="ts">
import { Bot } from "@lucide/vue";
import { ref } from "vue";

/**
 * An agent's icon. If a file named `/agents/<agent id>.svg` exists in the UI's `public/agents/` folder it is shown (drop an
 * official logo there, supplied by its owner and unaltered); otherwise a neutral icon. No vendor logo is shipped in the
 * repository: trademarks are used only with their owner's permission (see CLAUDE.md).
 */
const props = defineProps<{ agent?: string }>();
const missing = ref(false);
</script>

<template>
  <img v-if="agent && !missing" :src="`/agents/${agent}.svg`" alt="" aria-hidden="true" class="size-3.5 shrink-0" @error="missing = true" />
  <Bot v-else class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
</template>
