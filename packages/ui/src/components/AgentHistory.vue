<script setup lang="ts">
import SelectMenu from "./SelectMenu.vue";
import PageShell from "./PageShell.vue";
import type { ExternalSession, LinkKind } from "@maalem/protocol";
import { LINK_KINDS } from "@maalem/protocol";
import { Check, ChevronRight, Download, Link2, LoaderCircle, RefreshCw, Search } from "@lucide/vue";
import { computed, onMounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { toast } from "vue-sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { canRecover, filterSessions, fmtSize, fmtUsd, groupByProject, LINK_KEY, LINK_LABEL, LINK_LABEL_REVERSE, type ProjectGroup, totalCost, workspaceFor } from "@/lib/history";
import { ago } from "@/lib/sessionmeta";
import { cn } from "@/lib/utils";
import { useMaalem } from "@/stores/maalem";

/** The sessions an agent kept on this machine, by project: pick the ones to bring into Maalem, read one, link it to a Maalem session. Any agent whose provider exposes `history`. */
const { t } = useI18n();
const store = useMaalem();
const AGENT = computed(() => store.historyAgent);
const agentLabel = computed(() => store.agents.find((a) => a.id === AGENT.value)?.label ?? AGENT.value);
const query = ref("");
const period = ref("");
const PERIODS = computed(() => [{ value: "", label: t("recover.anyTime") }, { value: "7", label: t("recover.lastDays", { count: 7 }) }, { value: "30", label: t("recover.lastDays", { count: 30 }) }]);
const data = computed(() => store.externalSessions[AGENT.value]);
const all = computed(() => data.value?.sessions ?? []);
const now = Date.now();
const shown = computed(() => filterSessions(all.value, { query: query.value, hideMaalem: true, onlyRemote: false }).filter((s) => !period.value || now - s.updatedAt < Number(period.value) * 86_400_000));
const groups = computed(() => groupByProject(shown.value, store.repos));

onMounted(() => store.isAdmin && store.loadHistory(AGENT.value));
watch(AGENT, (a) => { picked.value = new Set(); if (store.isAdmin) store.loadHistory(a); });

// ---- which ones
const picked = ref(new Set<string>());
const chosen = computed(() => shown.value.filter((s) => picked.value.has(s.id) && canRecover(s))); // what a filter hides is not taken along unseen
const toTake = (list: ExternalSession[]) => list.filter(canRecover);
const stateOf = (list: ExternalSession[]) => { const l = toTake(list); const n = l.filter((s) => picked.value.has(s.id)).length; return { none: !l.length, all: !!l.length && n === l.length, some: n > 0 && n < l.length }; };
function pick(list: ExternalSession[], on: boolean) {
  const next = new Set(picked.value);
  for (const s of toTake(list)) if (on) next.add(s.id); else next.delete(s.id);
  picked.value = next;
}
const unfolded = ref(new Set<string>());
const isOpen = (g: ProjectGroup) => unfolded.value.has(g.cwd) || !!query.value.trim() || groups.value.length === 1;
const fold = (g: ProjectGroup) => { const n = new Set(unfolded.value); if (!n.delete(g.cwd)) n.add(g.cwd); unfolded.value = n; };

// ---- where, and go
const AUTO = "";
const into = ref(AUTO);
const places = computed(() => [{ value: AUTO, label: t("recover.byRepository") }, ...store.workspaces.map((w) => ({ value: w.id, label: w.name }))]);
async function recover() {
  const list = chosen.value;
  const r = await store.recover(AGENT.value, list.map((s) => ({ id: s.id, workspaceId: into.value || workspaceFor(s, store.workspaces, store.workspace?.id) })));
  picked.value = new Set();
  const done = list.length - r.failed.length;
  if (r.error) toast.error(r.error);
  else if (r.failed.length) toast.error(t("recover.failed", { count: r.failed.length }, r.failed.length), { description: `${all.value.find((s) => s.id === r.failed[0]!.id)?.title ?? ""} : ${r.failed[0]!.error}` });
  if (!r.error && done) toast.success(t("recover.done", { count: done }, done));
}

// ---- link one to a Maalem session
const linking = ref("");
const linkTo = ref("");
const linkKind = ref<LinkKind>("related");
const kindName = (k: LinkKind) => t(`historyLib.kind.${LINK_KEY[k]}`);
function startLink(s: ExternalSession) {
  linking.value = linking.value === s.id ? "" : s.id;
  linkTo.value = store.wsSessions.find((x) => !x.reviewOf)?.id ?? "";
  linkKind.value = "related";
}
function doLink(s: ExternalSession) {
  if (!linkTo.value) return;
  // read as "<this Maalem session> <relation> <the outside session>"
  store.addLink({ kind: "maalem", id: linkTo.value }, { kind: "external", agent: AGENT.value, id: s.id }, linkKind.value);
  linking.value = "";
}
const linksOf = (id: string) => store.wsLinks.filter((l) => (l.from.kind === "external" && l.from.id === id) || (l.to.kind === "external" && l.to.id === id));
const otherEnd = (l: ReturnType<typeof linksOf>[number]) => (l.from.kind === "maalem" ? l.from : l.to);
</script>

<template>
  <PageShell wide :title="t('recover.title', { agent: agentLabel })">
    <template #actions>
      <SelectMenu v-if="store.withHistory.length > 1" v-model="store.historyAgent" :label="t('claudeSessions.agentLabel')" :options="store.withHistory.map((a) => ({ value: a.id, label: a.label }))" />
      <Button v-if="store.isAdmin" size="sm" variant="ghost" class="size-8 p-0" :title="t('claudeSessions.refresh')" :aria-label="t('claudeSessions.refresh')" :disabled="data?.loading" @click="store.loadHistory(AGENT)"><RefreshCw :class="cn('size-3.5', data?.loading && 'animate-spin')" /></Button>
    </template>

    <p v-if="!store.isAdmin" class="rounded-md border p-3 text-sm text-muted-foreground">{{ t("claudeSessions.adminOnly") }}</p>
    <template v-else>
      <p class="text-sm text-muted-foreground">{{ t("recover.help", { agent: agentLabel }) }}</p>
      <p v-if="data?.error" class="rounded-md border border-red-500/40 bg-red-500/10 p-3 text-sm text-red-300" role="alert">{{ data.error }}</p>

      <div class="flex flex-wrap items-center gap-2 text-sm">
        <div class="relative min-w-48 flex-1">
          <Search class="pointer-events-none absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
          <Input v-model="query" class="pl-8" :placeholder="t('claudeSessions.searchPlaceholder')" :aria-label="t('claudeSessions.searchLabel')" />
        </div>
        <SelectMenu v-model="period" class="h-9" :label="t('recover.period')" :options="PERIODS" />
      </div>

      <div class="flex items-center gap-3 px-3 text-xs text-muted-foreground tabular-nums">
        <label v-if="shown.length" class="flex cursor-pointer items-center gap-3 text-foreground"><input type="checkbox" class="size-4 accent-primary" :checked="stateOf(shown).all" :indeterminate="stateOf(shown).some" :disabled="stateOf(shown).none" @change="pick(shown, ($event.target as HTMLInputElement).checked)" /> {{ t("recover.all") }}</label>
        <span class="ml-auto">{{ t("claudeSessions.sessionsCount", { count: shown.length }, shown.length) }} · {{ t("claudeSessions.projectsCount", { count: groups.length }, groups.length) }}<span v-if="data?.loading">{{ t("claudeSessions.reading") }}</span></span>
      </div>

      <p v-if="!data?.loading && !shown.length" class="py-6 text-center text-sm text-muted-foreground">{{ t("claudeSessions.noMatch") }}</p>

      <div v-if="groups.length" class="divide-y rounded-lg border">
        <section v-for="g in groups" :key="g.cwd" :aria-label="g.name">
          <div class="flex items-center gap-3 px-3">
            <Check v-if="stateOf(g.sessions).none" class="size-4 shrink-0 text-emerald-400" :aria-label="t('recover.recovered')" />
            <input v-else type="checkbox" class="size-4 shrink-0 accent-primary" :aria-label="t('recover.wholeProject', { name: g.name })" :checked="stateOf(g.sessions).all" :indeterminate="stateOf(g.sessions).some" @change="pick(g.sessions, ($event.target as HTMLInputElement).checked)" />
            <button type="button" class="flex min-w-0 flex-1 items-center gap-2 py-2.5 text-left" :aria-expanded="isOpen(g)" @click="fold(g)">
              <ChevronRight :class="cn('size-3.5 shrink-0 text-muted-foreground transition-transform', isOpen(g) && 'rotate-90')" />
              <span class="shrink-0 text-sm font-medium">{{ g.name }}</span>
              <span class="min-w-0 flex-1 truncate text-xs text-muted-foreground" :title="g.cwd">{{ g.repoId || g.root ? g.cwd : t("recover.noRepository") }}</span>
              <span class="shrink-0 text-xs tabular-nums text-muted-foreground">{{ g.sessions.length }} · {{ ago(g.updatedAt) || t("claudeSessions.justNow") }}</span>
            </button>
          </div>
          <ul v-if="isOpen(g)" class="pb-2">
            <li v-for="s in g.sessions" :key="s.id" class="px-3">
              <div class="group flex items-center gap-3 rounded-md py-1 hover:bg-accent/40">
                <Check v-if="!canRecover(s)" class="size-4 shrink-0 text-emerald-400" aria-hidden="true" />
                <input v-else type="checkbox" class="size-4 shrink-0 accent-primary" :aria-label="s.title" :checked="picked.has(s.id)" @change="pick([s], ($event.target as HTMLInputElement).checked)" />
                <button type="button" class="min-w-0 flex-1 pl-5 text-left" :title="s.firstPrompt && s.firstPrompt !== s.title ? s.firstPrompt : s.title" @click="store.showExternal(AGENT, s.id)">
                  <span class="block truncate text-[0.8125rem]">{{ s.title }}</span>
                  <span class="flex flex-wrap items-center gap-x-2 text-[0.6875rem] text-muted-foreground">
                    <span>{{ ago(s.updatedAt) || t("claudeSessions.justNow") }}</span>
                    <span v-if="s.branch && s.branch !== 'HEAD'" class="font-mono">{{ s.branch }}</span>
                    <span v-if="s.costUsd" class="tabular-nums">{{ fmtUsd(s.costUsd) }}</span>
                    <span v-if="s.remote">{{ t("claudeSessions.remote") }}</span>
                    <span v-if="s.maalemSession" class="text-emerald-300">{{ t("claudeSessions.inMaalem") }}</span>
                    <span v-else-if="s.kept" class="text-emerald-300">{{ s.gone ? t("recover.onlyHere", { agent: agentLabel }) : t("recover.recovered") }}</span>
                  </span>
                </button>
                <Button size="sm" variant="ghost" class="mr-1 size-7 shrink-0 p-0 text-muted-foreground opacity-0 focus-visible:opacity-100 group-hover:opacity-100 max-md:opacity-100" :title="t('claudeSessions.linkButton')" :aria-label="t('claudeSessions.linkButton')" :aria-expanded="linking === s.id" @click="startLink(s)"><Link2 class="size-3.5" /></Button>
              </div>
              <p v-for="l in linksOf(s.id)" :key="l.id" class="flex items-center gap-1 pl-12 text-[0.6875rem] text-violet-300">
                <Link2 class="size-3" /> {{ t("claudeSessions.linkRead", { name: store.sessionLabel(otherEnd(l).id), relation: l.from.kind === "maalem" ? LINK_LABEL[l.kind] : LINK_LABEL_REVERSE[l.kind] }) }}
                <button type="button" class="hover:text-foreground" :title="t('claudeSessions.removeLink')" :aria-label="t('claudeSessions.removeLinkWith', { name: store.sessionLabel(otherEnd(l).id) })" @click="store.deleteLink(l.id)">×</button>
              </p>
              <form v-if="linking === s.id" class="my-1 ml-12 flex flex-wrap items-center gap-2 rounded-md border bg-muted/30 p-2.5 text-sm" @submit.prevent="doLink(s)">
                <p v-if="!store.wsSessions.length" class="text-muted-foreground">{{ t("claudeSessions.noMaalemSession") }}</p>
                <template v-else>
                  <SelectMenu v-model="linkTo" class="flex-1" :label="t('claudeSessions.maalemSession')" :options="store.wsSessions.filter((y) => !y.reviewOf).map((x) => ({ value: x.id, label: store.sessionLabel(x.id) }))" />
                  <SelectMenu :model-value="linkKind" :label="t('claudeSessions.kindLabel')" :options="LINK_KINDS.map((k) => ({ value: k, label: t('claudeSessions.kindThisClaude', { kind: kindName(k) }) }))" @update:model-value="linkKind = $event as LinkKind" />
                  <Button type="submit" size="sm" :disabled="!linkTo">{{ t("claudeSessions.relate") }}</Button>
                </template>
              </form>
            </li>
          </ul>
        </section>
      </div>
      <p v-if="shown.length" class="px-3 text-xs text-muted-foreground tabular-nums">{{ t("recover.cost", { cost: fmtUsd(totalCost(shown)) }) }}</p>

      <!-- what is picked, always in view -->
      <div v-if="store.keeping || chosen.length" class="sticky bottom-0 z-10 flex flex-wrap items-center gap-3 rounded-lg border bg-popover px-3 py-2.5 text-sm shadow-xl" role="status">
        <template v-if="store.keeping"><LoaderCircle class="size-4 animate-spin motion-reduce:animate-none" /> {{ t("recover.progress", { done: store.keeping.done, total: store.keeping.total }) }}</template>
        <template v-else>
          <span class="tabular-nums">{{ t("recover.picked", { count: chosen.length }, chosen.length) }} <span class="text-muted-foreground">· {{ fmtSize(chosen.reduce((n, s) => n + (s.size ?? 0), 0)) }}</span></span>
          <span class="ml-auto flex items-center gap-2 text-xs text-muted-foreground">{{ t("recover.into") }} <SelectMenu v-model="into" :label="t('recover.into')" :options="places" /></span>
          <Button size="sm" @click="recover"><Download class="size-3.5" /> {{ t("recover.go") }}</Button>
        </template>
      </div>
    </template>
  </PageShell>
</template>
