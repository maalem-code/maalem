<script setup lang="ts">
import type { SessionState } from "@maalem/protocol";
import { computed } from "vue";
import { Badge } from "@/components/ui/badge";

const props = defineProps<{ state: SessionState }>();

const LABEL: Record<SessionState, string> = {
  starting: "démarrage",
  idle: "en attente",
  working: "travaille",
  "waiting-approval": "approbation",
  suspended: "suspendue",
  failed: "erreur",
  closed: "fermée",
};
const cls = computed(
  () =>
    ({
      starting: "text-muted-foreground",
      idle: "text-muted-foreground",
      working: "border-emerald-500/50 text-emerald-400",
      "waiting-approval": "border-amber-500/60 bg-amber-500/15 text-amber-300",
      suspended: "border-sky-500/50 text-sky-300",
      failed: "border-red-500/60 text-red-400",
      closed: "text-muted-foreground opacity-60",
    })[props.state],
);
</script>

<template>
  <Badge variant="outline" :class="cls">
    <span v-if="state === 'working'" class="mr-1 size-1.5 animate-pulse rounded-full bg-emerald-400" />
    {{ LABEL[state] }}
  </Badge>
</template>
