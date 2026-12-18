<script setup lang="ts">
import type { CheckResult } from "@maalem/protocol";
import { CircleCheck, CircleX, Loader2, Play, TimerOff, TriangleAlert } from "@lucide/vue";
import { computed } from "vue";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useMaalem } from "@/stores/maalem";

const store = useMaalem();
const rows = computed(() =>
  store.wsChecks.map((def) => ({ def, results: store.checkResults.filter((r) => r.checkId === def.id) })),
);
const busy = computed(() => store.checkResults.some((r) => r.status === "running"));
const seconds = (r: CheckResult) => (r.durationMs === undefined ? "" : r.durationMs < 1000 ? `${r.durationMs} ms` : `${(r.durationMs / 1000).toFixed(1)} s`);
const LABEL = { running: "en cours", passed: "réussi", failed: "en échec", timeout: "délai dépassé", error: "erreur" } as const;
</script>

<template>
  <section v-if="store.wsChecks.length" class="mb-4 rounded-lg border bg-card/40" aria-label="Vérifications">
    <div class="flex items-center gap-2 border-b px-3 py-1.5 text-sm">
      <span class="font-medium">Vérifications</span>
      <span v-if="store.requireChecks" class="rounded bg-amber-500/15 px-1.5 text-[11px] text-amber-300" title="La fusion locale exige que tout soit au vert">requises pour fusionner</span>
      <Button size="sm" variant="outline" class="ml-auto h-7" :disabled="busy || !store.selectedId" @click="store.runChecks()"><Play class="size-3.5" /> Tout lancer</Button>
    </div>
    <ul class="divide-y">
      <li v-for="row in rows" :key="row.def.id" class="px-3 py-1.5 text-[13px]">
        <div class="flex items-center gap-2">
          <span class="font-medium">{{ row.def.name }}</span>
          <code class="truncate text-[11px] text-muted-foreground">{{ row.def.command }}</code>
          <Button size="sm" variant="ghost" class="ml-auto h-6 px-2" :disabled="busy || !store.selectedId" title="Lancer cette vérification" @click="store.runChecks(row.def.id)"><Play class="size-3" /></Button>
        </div>
        <p v-if="!row.results.length" class="text-xs text-muted-foreground">Jamais lancée sur cette session.</p>
        <details v-for="r in row.results" :key="r.runId" class="mt-0.5">
          <summary class="flex cursor-pointer items-center gap-1.5 text-xs">
            <Loader2 v-if="r.status === 'running'" class="size-3.5 animate-spin text-sky-400" />
            <CircleCheck v-else-if="r.status === 'passed'" class="size-3.5 text-emerald-400" />
            <TimerOff v-else-if="r.status === 'timeout'" class="size-3.5 text-red-400" />
            <CircleX v-else class="size-3.5 text-red-400" />
            <span :class="cn(r.status === 'passed' ? 'text-emerald-300' : r.status === 'running' ? 'text-sky-300' : 'text-red-300')">{{ LABEL[r.status] }}</span>
            <span v-if="store.wsRepos.length > 1 || store.selected?.mounts.length! > 1" class="text-muted-foreground">· {{ r.mount }}</span>
            <span class="text-muted-foreground">{{ seconds(r) }}</span>
            <span v-if="r.stale" class="flex items-center gap-1 text-amber-300" title="Un tour de l'agent a eu lieu depuis : le code a pu changer"><TriangleAlert class="size-3" /> périmé</span>
            <span v-if="r.by" class="text-muted-foreground">· {{ store.userName(r.by) }}</span>
          </summary>
          <pre v-if="r.output" class="mt-1 max-h-60 overflow-auto rounded bg-background/60 p-2 font-mono text-[11px] leading-4">{{ r.output }}</pre>
        </details>
      </li>
    </ul>
  </section>
</template>
