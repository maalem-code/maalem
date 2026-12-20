<script setup lang="ts">
import type { ExternalSession, LinkKind } from "@maalem/protocol";
import { LINK_KINDS } from "@maalem/protocol";
import { Download, Link2, Radio, RefreshCw, Search } from "@lucide/vue";
import { computed, onMounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import AgentIcon from "./AgentIcon.vue";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { filterSessions, fmtUsd, groupByProject, LINK_KEY, LINK_LABEL, LINK_LABEL_REVERSE, repoFor, totalCost } from "@/lib/history";
import { ago } from "@/lib/sessionmeta";
import { cn } from "@/lib/utils";
import { useMaalem } from "@/stores/maalem";

/** The sessions an agent kept on this machine, all projects together: browse, adopt into the workspace, link to a Maalem session. Any agent whose provider exposes `history`. */
const { t } = useI18n();
const store = useMaalem();
const withHistory = computed(() => store.agents.filter((a) => a.hasHistory));
const AGENT = computed(() => store.historyAgent);
const agentLabel = computed(() => store.agents.find((a) => a.id === AGENT.value)?.label ?? AGENT.value);
const query = ref("");
const hideMaalem = ref(true);
const onlyRemote = ref(false);
const data = computed(() => store.externalSessions[AGENT.value]);
const all = computed(() => data.value?.sessions ?? []);
const shown = computed(() => filterSessions(all.value, { query: query.value, hideMaalem: hideMaalem.value, onlyRemote: onlyRemote.value }));
const groups = computed(() => groupByProject(shown.value));
const remoteCount = computed(() => all.value.filter((s) => s.remote).length);

onMounted(() => store.isAdmin && store.loadHistory(AGENT.value));
watch(AGENT, (a) => store.isAdmin && store.loadHistory(a));

// one inline form open at a time: importing or linking one session
const open = ref<{ id: string; mode: "import" | "link" } | null>(null);
const repoPick = ref<string[]>([]);
const linkTo = ref("");
const linkKind = ref<LinkKind>("related");
const kindName = (k: LinkKind) => t(`historyLib.kind.${LINK_KEY[k]}`);
function toggle(s: ExternalSession, mode: "import" | "link") {
  if (open.value?.id === s.id && open.value.mode === mode) return void (open.value = null);
  open.value = { id: s.id, mode };
  if (mode === "import") {
    const r = repoFor(s.cwd, store.wsRepos);
    repoPick.value = r ? [r] : store.wsRepos.length === 1 ? [store.wsRepos[0]!.id] : [];
  } else {
    linkTo.value = store.wsSessions.find((x) => !x.reviewOf)?.id ?? "";
    linkKind.value = "related";
  }
}
function doImport(s: ExternalSession) {
  store.createSession({ repoIds: repoPick.value, agent: AGENT.value, adopt: s.id });
  open.value = null;
}
function doLink(s: ExternalSession) {
  if (!linkTo.value) return;
  // read as "<this Maalem session> <relation> <the Claude session>"
  store.addLink({ kind: "maalem", id: linkTo.value }, { kind: "external", agent: AGENT.value, id: s.id }, linkKind.value);
  open.value = null;
}
const linksOf = (id: string) => store.wsLinks.filter((l) => (l.from.kind === "external" && l.from.id === id) || (l.to.kind === "external" && l.to.id === id));
const otherEnd = (l: ReturnType<typeof linksOf>[number]) => (l.from.kind === "maalem" ? l.from : l.to);
</script>

<template>
  <div class="mx-auto flex max-w-4xl flex-col gap-4 p-4 md:p-6" :aria-label="t('claudeSessions.title', { agent: agentLabel })">
    <header class="flex flex-wrap items-center gap-3">
      <AgentIcon :agent="AGENT" class="size-5" />
      <h2 class="min-w-0 flex-1 text-lg font-semibold">{{ t("claudeSessions.title", { agent: agentLabel }) }}</h2>
      <select v-if="withHistory.length > 1" v-model="store.historyAgent" class="h-8 rounded-md border bg-background px-2 text-xs" :aria-label="t('claudeSessions.agentLabel')"><option v-for="a in withHistory" :key="a.id" :value="a.id">{{ a.label }}</option></select>
      <Button v-if="store.isAdmin" size="sm" variant="outline" class="h-8" :disabled="data?.loading" @click="store.loadHistory(AGENT)"><RefreshCw :class="cn('size-3.5', data?.loading && 'animate-spin')" /> {{ t("claudeSessions.refresh") }}</Button>
    </header>

    <p v-if="!store.isAdmin" class="rounded-md border p-3 text-sm text-muted-foreground">{{ t("claudeSessions.adminOnly") }}</p>
    <template v-else>
      <i18n-t keypath="claudeSessions.help" tag="p" scope="global" class="text-sm text-muted-foreground">
        <template #agent>{{ agentLabel }}</template>
        <template #import><strong class="font-medium text-foreground">{{ t("claudeSessions.helpImport") }}</strong></template>
        <template #link><strong class="font-medium text-foreground">{{ t("claudeSessions.helpLink") }}</strong></template>
      </i18n-t>
      <p v-if="data?.error" class="rounded-md border border-red-500/40 bg-red-500/10 p-3 text-sm text-red-300" role="alert">{{ data.error }}</p>

      <div class="flex flex-wrap items-center gap-3 text-sm">
        <div class="relative min-w-48 flex-1">
          <Search class="pointer-events-none absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
          <Input v-model="query" class="pl-8" :placeholder="t('claudeSessions.searchPlaceholder')" :aria-label="t('claudeSessions.searchLabel')" />
        </div>
        <label class="flex items-center gap-1.5"><input v-model="hideMaalem" type="checkbox" /> {{ t("claudeSessions.hideMaalem") }}</label>
        <label class="flex items-center gap-1.5" :title="remoteCount ? '' : t('claudeSessions.noRemote')"><input v-model="onlyRemote" type="checkbox" /> {{ t("claudeSessions.onlyRemote", { count: remoteCount }) }}</label>
      </div>

      <p class="text-xs text-muted-foreground tabular-nums">{{ t("claudeSessions.summary", { sessions: t("claudeSessions.sessionsCount", { count: shown.length }, shown.length), projects: t("claudeSessions.projectsCount", { count: groups.length }, groups.length), cost: fmtUsd(totalCost(shown)) }) }}<span v-if="data?.loading">{{ t("claudeSessions.reading") }}</span></p>
      <p class="rounded-md border border-dashed p-2.5 text-xs text-muted-foreground"><Radio class="mr-1 inline size-3.5" />{{ t("claudeSessions.remoteNote") }}</p>

      <p v-if="!data?.loading && !shown.length" class="py-6 text-center text-sm text-muted-foreground">{{ t("claudeSessions.noMatch") }}</p>

      <section v-for="g in groups" :key="g.cwd" class="flex flex-col rounded-lg border" :aria-label="g.name">
        <div class="flex items-baseline gap-2 border-b px-3 py-2">
          <h3 class="text-sm font-semibold">{{ g.name }}</h3>
          <span class="min-w-0 flex-1 truncate font-mono text-[11px] text-muted-foreground" :title="g.cwd">{{ g.cwd }}</span>
          <span class="shrink-0 text-xs tabular-nums text-muted-foreground">{{ g.sessions.length }} · {{ fmtUsd(g.costUsd) }}</span>
        </div>
        <ul>
          <li v-for="s in g.sessions" :key="s.id" class="border-b px-3 py-2 last:border-b-0">
            <div class="flex items-start gap-2">
              <div class="min-w-0 flex-1">
                <p class="truncate text-sm font-medium" :title="s.title">{{ s.title }}</p>
                <p v-if="s.firstPrompt && s.firstPrompt !== s.title" class="truncate text-xs text-muted-foreground" :title="s.firstPrompt">{{ s.firstPrompt }}</p>
                <p class="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
                  <span>{{ ago(s.updatedAt) || t("claudeSessions.justNow") }}</span>
                  <span v-if="s.costUsd" class="tabular-nums">{{ fmtUsd(s.costUsd) }}</span>
                  <span v-if="s.branch" class="font-mono">{{ s.branch }}</span>
                  <span v-if="s.remote" class="rounded bg-sky-500/15 px-1.5 text-sky-300">{{ t("claudeSessions.remote") }}</span>
                  <button v-if="s.maalemSession" type="button" class="rounded bg-emerald-500/15 px-1.5 text-emerald-300 hover:underline" :title="t('claudeSessions.inMaalemTitle')" @click="store.select(s.maalemSession!); store.view = { kind: 'session' }">{{ t("claudeSessions.inMaalem") }}</button>
                  <span v-for="l in linksOf(s.id)" :key="l.id" class="inline-flex items-center gap-1 rounded bg-violet-500/15 px-1.5 text-violet-300">
                    <Link2 class="size-3" /> {{ t("claudeSessions.linkRead", { name: store.sessionLabel(otherEnd(l).id), relation: l.from.kind === "maalem" ? LINK_LABEL[l.kind] : LINK_LABEL_REVERSE[l.kind] }) }}
                    <button type="button" class="hover:text-foreground" :title="t('claudeSessions.removeLink')" :aria-label="t('claudeSessions.removeLinkWith', { name: store.sessionLabel(otherEnd(l).id) })" @click="store.deleteLink(l.id)">×</button>
                  </span>
                </p>
              </div>
              <div class="flex shrink-0 gap-1">
                <Button size="sm" variant="outline" class="h-7" :aria-expanded="open?.id === s.id && open.mode === 'import'" @click="toggle(s, 'import')"><Download class="size-3.5" /> {{ t("claudeSessions.importButton") }}</Button>
                <Button size="sm" variant="ghost" class="h-7" :aria-expanded="open?.id === s.id && open.mode === 'link'" @click="toggle(s, 'link')"><Link2 class="size-3.5" /> {{ t("claudeSessions.linkButton") }}</Button>
              </div>
            </div>

            <form v-if="open?.id === s.id && open.mode === 'import'" class="mt-2 flex flex-col gap-2 rounded-md border bg-muted/30 p-2.5 text-sm" @submit.prevent="doImport(s)">
              <p v-if="!store.wsRepos.length" class="text-muted-foreground">{{ t("claudeSessions.noRepo") }}</p>
              <template v-else>
                <p class="text-xs text-muted-foreground">{{ t("claudeSessions.importRepos") }}</p>
                <label v-for="r in store.wsRepos" :key="r.id" class="flex items-center gap-2"><input v-model="repoPick" type="checkbox" :value="r.id" /> {{ r.name }} <span class="truncate font-mono text-[11px] text-muted-foreground">{{ r.path }}</span></label>
                <div><Button type="submit" size="sm" :disabled="!repoPick.length">{{ t("claudeSessions.resume") }}</Button></div>
              </template>
            </form>
            <form v-else-if="open?.id === s.id && open.mode === 'link'" class="mt-2 flex flex-wrap items-center gap-2 rounded-md border bg-muted/30 p-2.5 text-sm" @submit.prevent="doLink(s)">
              <p v-if="!store.wsSessions.length" class="text-muted-foreground">{{ t("claudeSessions.noMaalemSession") }}</p>
              <template v-else>
                <select v-model="linkTo" class="h-8 min-w-0 flex-1 rounded-md border bg-background px-2 text-xs" :aria-label="t('claudeSessions.maalemSession')"><option v-for="x in store.wsSessions.filter((y) => !y.reviewOf)" :key="x.id" :value="x.id">{{ store.sessionLabel(x.id) }}</option></select>
                <select v-model="linkKind" class="h-8 rounded-md border bg-background px-2 text-xs" :aria-label="t('claudeSessions.kindLabel')"><option v-for="k in LINK_KINDS" :key="k" :value="k">{{ t("claudeSessions.kindThisClaude", { kind: kindName(k) }) }}</option></select>
                <Button type="submit" size="sm" :disabled="!linkTo">{{ t("claudeSessions.relate") }}</Button>
              </template>
            </form>
          </li>
        </ul>
      </section>
    </template>
  </div>
</template>
