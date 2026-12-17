<script setup lang="ts">
import { ShieldQuestion } from "@lucide/vue";
import type { TranscriptItem } from "@/lib/transcript";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useMaalem } from "@/stores/maalem";

type Perm = Extract<TranscriptItem, { kind: "permission" }>;
defineProps<{ item: Perm }>();
const store = useMaalem();
const isReject = (kind: string) => kind.startsWith("reject");
</script>

<template>
  <div :class="cn('max-w-3xl rounded-lg border p-3', item.resolved ? 'opacity-60' : 'border-amber-500/60 bg-amber-500/10')">
    <div class="flex items-center gap-2 text-sm font-medium">
      <ShieldQuestion class="size-4 text-amber-400" /> Approbation demandée : <span class="font-mono">{{ item.title }}</span>
    </div>
    <pre v-if="item.rawInput" class="mt-2 max-h-48 overflow-auto rounded bg-background/60 p-2 text-xs text-muted-foreground">{{ JSON.stringify(item.rawInput, null, 2) }}</pre>
    <div v-if="!item.resolved" class="mt-3 flex flex-wrap gap-2">
      <Button
        v-for="o in item.options"
        :key="o.optionId"
        size="sm"
        :variant="isReject(o.kind) ? 'outline' : o.kind === 'allow_once' ? 'default' : 'secondary'"
        @click="store.decide(item.id, o.optionId)"
      >{{ o.name }}</Button>
      <Button size="sm" variant="ghost" @click="store.decide(item.id, null)">Annuler</Button>
    </div>
    <p v-else class="mt-2 text-xs text-muted-foreground">→ {{ item.chosen ?? "annulé" }}<span v-if="item.reason"> ({{ item.reason }})</span></p>
  </div>
</template>
