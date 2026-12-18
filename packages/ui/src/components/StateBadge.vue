<script setup lang="ts">
import { CircleAlert, CircleCheck, CircleDashed, CirclePause, CircleX, LoaderCircle, ShieldQuestion } from "@lucide/vue";
import type { SessionState } from "@maalem/protocol";
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { cn } from "@/lib/utils";

/** A session's state as an icon (the words are the tooltip and the screen-reader label). */
const props = defineProps<{ state: SessionState }>();

const { t } = useI18n();
const ICON = { starting: CircleDashed, idle: CircleCheck, working: LoaderCircle, "waiting-approval": ShieldQuestion, suspended: CirclePause, failed: CircleAlert, closed: CircleX };
const COLOR: Record<SessionState, string> = {
  starting: "text-muted-foreground animate-pulse",
  idle: "text-muted-foreground",
  working: "text-emerald-400 animate-spin",
  "waiting-approval": "text-amber-300 animate-pulse",
  suspended: "text-sky-300",
  failed: "text-red-400",
  closed: "text-muted-foreground opacity-60",
};
const label = computed(() => t(`stateBadge.${props.state}`));
const icon = computed(() => ICON[props.state]);
</script>

<template>
  <span class="inline-flex shrink-0 items-center" role="img" :title="label" :aria-label="label">
    <component :is="icon" :class="cn('size-4', COLOR[state])" />
  </span>
</template>
