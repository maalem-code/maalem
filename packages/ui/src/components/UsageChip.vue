<script setup lang="ts">
import { formatTag } from "@/i18n";
import { useI18n } from "vue-i18n";
import { Gauge } from "@lucide/vue";
import { computed, ref, watch } from "vue";
import { cn } from "@/lib/utils";
import { choiceName, fmtCost, fmtTokens, meterLabel, optionOf, poolLabel, windowLabel } from "@/lib/sessionmeta";
import { useMaalem } from "@/stores/maalem";

const store = useMaalem();
const { t } = useI18n();
const open = ref(false);
const m = computed(() => store.meta);
const pct = computed(() => (m.value.contextSize ? Math.min(100, Math.round(((m.value.contextUsed ?? 0) / m.value.contextSize) * 100)) : null));
const model = computed(() => {
  const o = optionOf(m.value, "model");
  return o ? choiceName(o) : undefined;
});
// refresh the account's limits whenever the panel opens
watch(open, (o) => o && store.fetchQuota());
const ring = (p: number) => (p >= 90 ? "stroke-red-500" : p >= 70 ? "stroke-amber-500" : "stroke-emerald-500");
const chipTitle = computed(() => [pct.value !== null ? t("usageChip.context", { pct: pct.value }) : "", m.value.cost ? fmtCost(m.value.cost) : "", t("usageChip.accountLimits")].filter(Boolean).join(" · "));
const bar = (p: number) => (p >= 90 ? "bg-red-500" : p >= 70 ? "bg-amber-500" : "bg-emerald-500");
const resets = (iso?: string | null) => (iso ? new Date(iso).toLocaleString(formatTag.value, { weekday: "short", hour: "2-digit", minute: "2-digit" }) : "");
</script>

<template>
  <div class="relative">
    <button type="button" class="grid size-6 place-items-center rounded text-muted-foreground hover:bg-accent" :title="chipTitle" :aria-label="chipTitle" :aria-expanded="open" @click="open = !open">
      <svg v-if="pct !== null" viewBox="0 0 20 20" class="size-4 -rotate-90">
        <circle cx="10" cy="10" r="7.5" fill="none" stroke="currentColor" stroke-width="2.5" class="opacity-20" />
        <circle cx="10" cy="10" r="7.5" fill="none" stroke-width="2.5" stroke-linecap="round" :class="ring(pct)" :stroke-dasharray="`${(pct / 100) * 47.1} 47.1`" />
      </svg>
      <Gauge v-else class="size-3.5" />
    </button>

    <div v-if="open" class="absolute bottom-9 right-0 z-20 w-80 rounded-lg border bg-popover p-3 text-xs shadow-lg" @keydown.esc="open = false">
      <section class="flex flex-col gap-2">
        <h4 class="font-medium">{{ t("usageChip.thisSession") }}</h4>
        <div v-if="model" class="flex justify-between"><span class="text-muted-foreground">{{ t("usageChip.model") }}</span><span>{{ model }}</span></div>
        <div v-if="m.modelId" class="flex justify-between"><span class="text-muted-foreground">{{ t("usageChip.lastReply") }}</span><span class="font-mono">{{ m.modelId }}</span></div>
        <div v-if="pct !== null" class="flex flex-col gap-1">
          <div class="flex justify-between"><span class="text-muted-foreground">{{ t("usageChip.contextLabel") }}</span><span class="tabular-nums">{{ fmtTokens(m.contextUsed ?? 0) }} / {{ fmtTokens(m.contextSize ?? 0) }} ({{ pct }} %)</span></div>
          <span class="h-1.5 overflow-hidden rounded-full bg-muted"><span :class="cn('block h-full', bar(pct))" :style="{ width: `${pct}%` }" /></span>
        </div>
        <div v-if="m.cost" class="flex justify-between"><span class="text-muted-foreground">{{ t("usageChip.cost") }}</span><span class="tabular-nums">{{ fmtCost(m.cost) }}</span></div>
        <div class="flex justify-between"><span class="text-muted-foreground">{{ t("usageChip.turns") }}</span><span class="tabular-nums">{{ m.turns }}</span></div>
        <template v-if="m.tokens.total">
          <div class="flex justify-between"><span class="text-muted-foreground">{{ t("usageChip.tokensInOut") }}</span><span class="tabular-nums">{{ fmtTokens(m.tokens.input) }} / {{ fmtTokens(m.tokens.output) }}</span></div>
          <div class="flex justify-between"><span class="text-muted-foreground">{{ t("usageChip.cache") }}</span><span class="tabular-nums">{{ fmtTokens(m.tokens.cacheRead) }} / {{ fmtTokens(m.tokens.cacheWrite) }}</span></div>
        </template>
      </section>

      <section class="mt-3 flex flex-col gap-3 border-t pt-3">
        <h4 class="font-medium">{{ t("usageChip.limitsTitle") }}</h4>
        <p v-if="store.quota === null" class="text-muted-foreground">{{ t("usageChip.reading") }}</p>
        <p v-else-if="!store.quota.length" class="text-muted-foreground">{{ t("usageChip.noLimits") }}</p>
        <div v-for="p in store.quota ?? []" :key="p.poolId" class="flex flex-col gap-1.5">
          <div class="flex items-center justify-between"><span>{{ poolLabel(p.poolId, p.label) }}</span><span v-if="p.state && p.state !== 'available'" class="text-amber-300">{{ p.state === "exhausted" ? t("usageChip.exhausted") : p.state === "unavailable" ? t("usageChip.unavailable") : p.state }}</span></div>
          <p v-if="p.description && !p.meters.length" class="text-muted-foreground">{{ p.description }}</p>
          <div v-for="mt in p.meters" :key="mt.meterId" class="flex flex-col gap-0.5">
            <div class="flex justify-between text-muted-foreground">
              <span>{{ meterLabel(mt.meterId, mt.label) }}<template v-if="windowLabel(mt.window)"> · {{ windowLabel(mt.window) }}</template></span>
              <span class="tabular-nums">
                <template v-if="mt.usedPercent != null">{{ Math.round(mt.usedPercent) }} %</template>
                <template v-else-if="mt.used != null">{{ mt.used }}<template v-if="mt.limit != null"> / {{ mt.limit }}</template> {{ mt.unit ?? "" }}</template>
              </span>
            </div>
            <span v-if="mt.usedPercent != null" class="h-1.5 overflow-hidden rounded-full bg-muted"><span :class="cn('block h-full', bar(mt.usedPercent))" :style="{ width: `${Math.min(100, mt.usedPercent)}%` }" /></span>
            <span v-if="mt.resetsAt" class="text-[0.6875rem] text-muted-foreground">{{ t("usageChip.resets", { when: resets(mt.resetsAt) }) }}</span>
          </div>
        </div>
      </section>
    </div>
  </div>
</template>
