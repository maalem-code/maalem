<script setup lang="ts">
import { formatTag } from "@/i18n";
import { budgetState, foldUsage, groupUsage, weekStart, type UsageGroup, type UsageSource } from "@maalem/protocol";
import { ArrowLeft } from "@lucide/vue";
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import { Button } from "@/components/ui/button";
import { fmtTokens } from "@/lib/sessionmeta";
import { cn } from "@/lib/utils";
import { useMaalem } from "@/stores/maalem";

const store = useMaalem();
const { t } = useI18n();
const group = ref<UsageGroup>("session");
const period = ref<"week" | "all">("week");
const GROUPS: { id: UsageGroup; label: string }[] = [
  { id: "session", label: "usageView.sessions" },
  { id: "task", label: "usageView.tasks" },
  { id: "person", label: "usageView.people" },
  { id: "week", label: "usageView.weeks" },
];

const usages = computed(() => store.wsSessions.map((s) => ({ s, u: foldUsage(store.events[s.id] ?? []) })));
const sources = computed<UsageSource[]>(() => usages.value.map(({ s, u }) => ({ id: s.id, title: s.title, ...(s.taskId ? { taskId: s.taskId } : {}), ...(s.createdBy ? { createdBy: s.createdBy } : {}), entries: u.entries })));
const currency = computed(() => usages.value.find((x) => x.u.cost > 0)?.u.currency ?? "USD");
const money = (n: number) => new Intl.NumberFormat(formatTag.value, { style: "currency", currency: currency.value, minimumFractionDigits: 2, maximumFractionDigits: n < 1 ? 3 : 2 }).format(n);
const since = computed(() => (period.value === "week" && group.value !== "week" ? weekStart(Date.now()) : 0));
const rows = computed(() => groupUsage(sources.value, group.value, since.value));
const total = computed(() => rows.value.reduce((n, r) => ({ cost: n.cost + r.cost, tokens: n.tokens + r.tokens.total, turns: n.turns + r.turns }), { cost: 0, tokens: 0, turns: 0 }));

const label = (key: string) => {
  if (group.value === "session") return store.sessionLabel(key) || key;
  if (group.value === "task") return key ? store.taskOf(key)?.title ?? key : t("usageView.noTask");
  if (group.value === "person") return key ? store.userName(key) : t("usageView.unknown");
  const d = new Date(Number(key));
  return t("usageView.weekOf", { date: d.toLocaleDateString(formatTag.value, { day: "numeric", month: "long", timeZone: "UTC" }) });
};
const share = (cost: number) => (total.value.cost > 0 ? Math.max(2, (cost / total.value.cost) * 100) : 0);

// budgets in force for this workspace (admins set them in the workspace settings)
const weekCost = computed(() => groupUsage(sources.value, "week").find((r) => Number(r.key) === weekStart(Date.now()))?.cost ?? 0);
const warnAt = computed(() => store.setting<number>("budget.warnAt") ?? 80);
const budgets = computed(() => [
  { label: t("usageView.thisWeekWorkspace"), used: weekCost.value, limit: store.setting<number>("budget.weekly.cost") ?? 0 },
  { label: t("usageView.bySession"), used: Math.max(0, ...usages.value.map((x) => x.u.cost)), limit: store.setting<number>("budget.session.cost") ?? 0, hint: t("usageView.mostExpensive") },
].filter((b) => b.limit > 0));
const mode = computed(() => store.setting<string>("budget.mode") ?? "stop");
</script>

<template>
  <div class="h-full overflow-y-auto p-6">
    <div class="mx-auto flex max-w-3xl flex-col gap-4">
      <div class="flex items-center gap-2">
        <Button size="sm" variant="ghost" @click="store.view = { kind: 'session' }"><ArrowLeft class="size-4" /></Button>
        <h2 class="min-w-0 flex-1 truncate text-lg font-semibold">{{ t("usageView.title", { workspace: store.workspace?.name ?? "" }) }}</h2>
      </div>
      <p class="text-xs text-muted-foreground">{{ t("usageView.intro") }}</p>

      <section v-if="budgets.length" class="flex flex-col gap-2 rounded-lg border p-3">
        <h3 class="text-sm font-medium">{{ t("usageView.budgets") }} <span class="text-xs font-normal text-muted-foreground">· {{ mode === "stop" ? t("usageView.modeStop") : t("usageView.modeWarn") }}, {{ t("usageView.alertAt", { pct: warnAt }) }}</span></h3>
        <div v-for="b in budgets" :key="b.label" class="flex flex-col gap-1">
          <div class="flex items-baseline gap-2 text-xs"><span>{{ b.label }}</span><span v-if="b.hint" class="text-muted-foreground">({{ b.hint }})</span><span class="ml-auto font-mono">{{ money(b.used) }} / {{ money(b.limit) }}</span></div>
          <div class="h-2 overflow-hidden rounded bg-muted"><div :class="cn('h-full', { ok: 'bg-emerald-500', warn: 'bg-amber-500', reached: 'bg-red-500', off: '' }[budgetState(b.used, b.limit, warnAt)])" :style="{ width: Math.min(100, (b.used / b.limit) * 100) + '%' }" /></div>
        </div>
      </section>
      <p v-else class="text-xs text-muted-foreground">{{ t("usageView.noBudget") }}</p>

      <div class="flex flex-wrap items-center gap-2">
        <div class="flex rounded-md border p-0.5 text-xs">
          <button v-for="g in GROUPS" :key="g.id" type="button" :class="cn('rounded px-2 py-1', group === g.id ? 'bg-accent text-foreground' : 'text-muted-foreground hover:text-foreground')" @click="group = g.id">{{ t(g.label) }}</button>
        </div>
        <div v-if="group !== 'week'" class="flex rounded-md border p-0.5 text-xs">
          <button type="button" :class="cn('rounded px-2 py-1', period === 'week' ? 'bg-accent text-foreground' : 'text-muted-foreground')" @click="period = 'week'">{{ t("usageView.thisWeek") }}</button>
          <button type="button" :class="cn('rounded px-2 py-1', period === 'all' ? 'bg-accent text-foreground' : 'text-muted-foreground')" @click="period = 'all'">{{ t("usageView.all") }}</button>
        </div>
        <span class="ml-auto text-xs text-muted-foreground">{{ t("usageView.total") }} <span class="font-mono text-foreground">{{ money(total.cost) }}</span> · {{ t("usageView.tokens", { tokens: fmtTokens(total.tokens) }) }} · {{ t("usageView.turns", { count: total.turns }) }}</span>
      </div>

      <p v-if="!rows.length" class="rounded-lg border p-4 text-sm text-muted-foreground">{{ t(since ? "usageView.emptyWeek" : "usageView.emptyWorkspace") }}</p>
      <ul v-else class="divide-y rounded-lg border">
        <li v-for="r in rows" :key="r.key" class="flex flex-col gap-1 px-3 py-2 text-sm">
          <div class="flex items-baseline gap-2"><span class="min-w-0 flex-1 truncate">{{ label(r.key) }}</span><span class="font-mono">{{ money(r.cost) }}</span><span class="w-24 text-right text-xs text-muted-foreground">{{ t("usageView.tokens", { tokens: fmtTokens(r.tokens.total) }) }}</span><span class="w-14 text-right text-xs text-muted-foreground">{{ t("usageView.turns", { count: r.turns }) }}</span></div>
          <div class="h-1 overflow-hidden rounded bg-muted"><div class="h-full bg-primary/60" :style="{ width: share(r.cost) + '%' }" /></div>
        </li>
      </ul>
    </div>
  </div>
</template>
