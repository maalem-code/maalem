<script setup lang="ts">
import type { HandoffInfo } from "@maalem/protocol";
import { ArrowRight, Check, FileText, MessageSquare, X } from "@lucide/vue";
import { computed, ref } from "vue";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { lineDiff } from "@/lib/linediff";
import { cn } from "@/lib/utils";
import { useMaalem } from "@/stores/maalem";

const props = defineProps<{ handoff: HandoffInfo }>();
const store = useMaalem();
const h = computed(() => props.handoff);
const pending = computed(() => h.value.status === "pending");
const current = computed(() => (h.value.taskId ? store.contracts[h.value.taskId] : undefined)?.at(-1));
const stale = computed(() => h.value.kind === "contract" && (current.value?.version ?? 0) !== (h.value.baseVersion ?? 0));
const edited = ref(props.handoff.text);
const editing = ref(false);
const rejecting = ref(false);
const reason = ref("");
const rows = computed(() => (h.value.kind === "contract" ? lineDiff(current.value?.content ?? "", edited.value) : []));
const changedText = computed(() => edited.value !== h.value.text);

function approve() {
  store.decideHandoff(h.value.id, "approve", changedText.value ? { text: edited.value } : {});
}
function reject() {
  store.decideHandoff(h.value.id, "reject", reason.value.trim() ? { reason: reason.value.trim() } : {});
}
const ROW = { add: "bg-emerald-500/15", del: "bg-red-500/15", ctx: "" } as const;
const SIGN = { add: "+", del: "-", ctx: " " } as const;
</script>

<template>
  <div :class="cn('rounded-lg border bg-card', pending && 'border-amber-500/40')">
    <div class="flex flex-wrap items-center gap-2 border-b px-3 py-2 text-sm">
      <component :is="h.kind === 'contract' ? FileText : MessageSquare" class="size-4 shrink-0" :class="pending ? 'text-amber-400' : 'text-muted-foreground'" />
      <span class="font-medium">{{ h.kind === "contract" ? "Proposition de contrat" : "Message" }}</span>
      <span class="min-w-0 truncate text-xs text-muted-foreground">
        {{ store.sessionLabel(h.from) }}
        <template v-if="h.kind === 'message'"><ArrowRight class="mx-1 inline size-3" />{{ store.sessionLabel(h.to) }}</template>
      </span>
      <Badge v-if="!pending" variant="outline" class="ml-auto text-[10px]">{{ h.status === "approved" ? "approuvé" : "refusé" }}</Badge>
    </div>

    <div class="flex flex-col gap-2 p-3">
      <p v-if="h.summary" class="text-sm">{{ h.summary }}</p>
      <p v-if="stale && pending" class="rounded border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-xs text-amber-300">
        Rédigée sur la version {{ h.baseVersion }}, le contrat est maintenant en version {{ current?.version ?? 0 }}: relisez le diff avant d'approuver.
      </p>

      <!-- contract: what would change -->
      <div v-if="h.kind === 'contract'" class="max-h-72 overflow-auto rounded border font-mono text-xs leading-5">
        <div v-for="(r, i) in rows" :key="i" :class="cn('flex min-w-max', ROW[r.type])">
          <span class="w-5 shrink-0 select-none text-center text-muted-foreground">{{ SIGN[r.type] }}</span>
          <span class="whitespace-pre pr-3">{{ r.text || " " }}</span>
        </div>
        <p v-if="!rows.length" class="p-2 text-muted-foreground">(vide)</p>
      </div>
      <!-- message: plain text, never rendered as HTML -->
      <p v-else-if="!editing" class="whitespace-pre-wrap break-words rounded border bg-muted/30 p-2 text-sm">{{ edited }}</p>

      <Textarea v-if="pending && editing" v-model="edited" :rows="h.kind === 'contract' ? 10 : 4" class="font-mono text-xs" />

      <template v-if="pending">
        <div v-if="rejecting" class="flex gap-2">
          <Input v-model="reason" placeholder="Raison du refus (transmise à l'agent, optionnelle)" class="h-8 text-xs" @keydown.enter="reject" />
          <Button size="sm" variant="destructive" @click="reject">Refuser</Button>
          <Button size="sm" variant="ghost" @click="rejecting = false">Annuler</Button>
        </div>
        <div v-else class="flex items-center gap-2">
          <Button size="sm" @click="approve"><Check class="size-4" /> Approuver{{ changedText ? " (modifié)" : "" }}</Button>
          <Button size="sm" variant="outline" @click="rejecting = true"><X class="size-4" /> Refuser</Button>
          <Button size="sm" variant="ghost" class="ml-auto" @click="editing = !editing">{{ editing ? "Fermer l'édition" : "Modifier avant d'approuver" }}</Button>
        </div>
      </template>
      <p v-else class="text-xs text-muted-foreground">{{ h.status === "approved" ? "Approuvé" : "Refusé" }}<template v-if="h.decidedBy"> par {{ store.userName(h.decidedBy) }}</template><template v-if="h.reason"> · Raison: {{ h.reason }}</template></p>
    </div>
  </div>
</template>
