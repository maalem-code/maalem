<script setup lang="ts">
import { BellRing } from "@lucide/vue";
import { useI18n } from "vue-i18n";
import { ATTENTION_LABEL } from "@/lib/attention";
import { cn } from "@/lib/utils";
import { useMaalem } from "@/stores/maalem";

/** The sessions that wait on the person. On a desktop it stays at the foot of the side panel, whatever the panel shows. */
const store = useMaalem();
const { t } = useI18n();
const emit = defineEmits<{ picked: [id: string] }>();
</script>

<template>
  <section v-if="store.attention.length" class="overflow-y-auto bg-amber-500/5" :aria-label="t('sessionPicker.attention')">
    <div class="flex items-center gap-1.5 px-3 pb-0.5 pt-1.5 text-[0.6875rem] uppercase tracking-wide text-amber-300">
      <BellRing class="size-3.5" /> {{ t("sessionPicker.attention") }} <span class="tabular-nums">{{ store.attention.length }}</span>
    </div>
    <button v-for="i in store.attention" :key="i.sessionId" type="button" class="flex min-h-8 w-full items-center gap-2 px-3 py-1 text-left text-[0.75rem] hover:bg-accent/50" @click="emit('picked', i.sessionId)">
      <span :class="cn('size-1.5 shrink-0 rounded-full', i.kind === 'approval' && 'bg-amber-400', i.kind === 'error' && 'bg-red-400', i.kind === 'handoff' && 'bg-sky-400', i.kind === 'done' && 'bg-emerald-400')" />
      <span class="min-w-0 flex-1">
        <span class="block truncate">{{ i.title }}</span>
        <span v-if="i.ask?.title" class="block truncate font-mono text-[0.6875rem] text-muted-foreground" :title="i.ask.title">{{ i.ask.title }}</span>
      </span>
      <span class="shrink-0 text-[0.6875rem] text-muted-foreground">{{ i.count > 1 ? `${i.count} · ` : "" }}{{ ATTENTION_LABEL[i.kind] }}</span>
    </button>
  </section>
</template>
