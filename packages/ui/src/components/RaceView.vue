<script setup lang="ts">
import { ArrowLeft, Check, ExternalLink } from "@lucide/vue";
import { computed, onMounted, watch } from "vue";
import { useI18n } from "vue-i18n";
import AgentIcon from "./AgentIcon.vue";
import StateBadge from "./StateBadge.vue";
import { Button } from "@/components/ui/button";
import { parseDiff } from "@/lib/diff";
import { cn } from "@/lib/utils";
import { useMaalem } from "@/stores/maalem";

const { t } = useI18n();
const store = useMaalem();
const raceId = computed(() => (store.view.kind === "race" ? store.view.id : ""));
const racers = computed(() => store.raceOf(raceId.value));
const label = (agent: string) => store.agents.find((a) => a.id === agent)?.label ?? agent;
const files = (id: string) => (store.diffs[id] ?? []).flatMap((p) => parseDiff(p.diff).map((f) => ({ ...f, path: (store.diffs[id]?.length ?? 0) > 1 ? `${p.mount}/${f.path}` : f.path })));
const totals = (id: string) => ({ adds: files(id).reduce((n, f) => n + f.adds, 0), dels: files(id).reduce((n, f) => n + f.dels, 0) });
const ask = (id: string) => store.send({ t: "diff", session: id });
// diffs are fetched when the page opens and each time a racer settles (a turn ended)
onMounted(() => racers.value.forEach((r) => ask(r.id)));
watch(() => racers.value.map((r) => `${r.id}:${r.state}:${r.lastSeq}`).join(), () => racers.value.filter((r) => r.state === "idle").forEach((r) => ask(r.id)));
// once decided (only one left) there is nothing to compare
watch(() => racers.value.length, (n) => { if (n < 2 && store.view.kind === "race") store.view = { kind: "session" }; });
const open = (id: string) => store.select(id);
const keep = (id: string) => store.keepRacer(id);
const lineClass = (t: string) => (t === "add" ? "bg-emerald-500/10 text-emerald-300" : t === "del" ? "bg-red-500/10 text-red-300" : t === "hunk" ? "text-sky-300" : "text-muted-foreground");
</script>

<template>
  <div class="flex h-full flex-col">
    <header class="window-bar flex min-h-12 shrink-0 items-center gap-2 border-b px-4 py-2 md:px-6">
      <Button size="icon" variant="ghost" class="-ml-2 size-8" :title="t('common.back')" @click="store.view = { kind: 'session' }"><ArrowLeft class="size-4" /></Button>
      <h2 class="min-w-0 truncate text-base font-semibold tracking-tight">{{ t("race.title", { count: racers.length }) }}</h2>
      <span class="hidden truncate text-xs text-muted-foreground md:inline">{{ t("race.note") }}</span>
    </header>
    <div class="grid min-h-0 flex-1 gap-px bg-border" :style="{ gridTemplateColumns: `repeat(${racers.length}, minmax(0, 1fr))` }">
      <section v-for="r in racers" :key="r.id" class="flex min-h-0 flex-col bg-background">
        <div class="flex flex-wrap items-center gap-2 border-b px-3 py-2 text-xs">
          <span class="inline-flex items-center gap-1 font-medium"><AgentIcon :agent="r.agent" />{{ label(r.agent) }}</span>
          <StateBadge :state="r.state" />
          <span class="font-mono text-emerald-400">+{{ totals(r.id).adds }}</span>
          <span class="font-mono text-red-400">-{{ totals(r.id).dels }}</span>
          <span class="text-muted-foreground">{{ t("race.files", { count: files(r.id).length }, files(r.id).length) }}</span>
          <div class="ml-auto flex gap-1">
            <Button size="sm" variant="ghost" class="h-6 px-2" :title="t('race.openSession')" @click="open(r.id)"><ExternalLink class="size-3.5" /></Button>
            <Button size="sm" class="h-6 px-2" :disabled="r.state === 'working'" :title="r.state === 'working' ? t('race.wait') : t('race.keepTitle')" @click="keep(r.id)"><Check class="size-3.5" /> {{ t("race.keep") }}</Button>
          </div>
        </div>
        <div class="min-h-0 flex-1 overflow-auto p-2 text-[0.6875rem] leading-snug">
          <p v-if="!files(r.id).length" class="p-2 text-muted-foreground">{{ r.state === "working" ? t("race.working") : t("race.noChanges") }}</p>
          <div v-for="f in files(r.id)" :key="f.path" class="mb-2 overflow-hidden rounded border">
            <div class="flex items-center gap-2 bg-muted/40 px-2 py-1 font-mono"><span class="min-w-0 flex-1 truncate">{{ f.path }}</span><span class="text-emerald-400">+{{ f.adds }}</span><span class="text-red-400">-{{ f.dels }}</span></div>
            <pre class="overflow-x-auto font-mono"><template v-for="(l, i) in f.lines.slice(0, 200)" :key="i"><span :class="cn('block whitespace-pre px-2', lineClass(l.type))">{{ l.text || " " }}</span></template><span v-if="f.lines.length > 200" class="block px-2 text-muted-foreground">{{ t("race.moreLines", { count: f.lines.length - 200 }) }}</span></pre>
          </div>
        </div>
      </section>
    </div>
  </div>
</template>
