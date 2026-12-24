<script setup lang="ts">
import { Boxes, Check, CircleAlert, FolderOpen, GitBranch, Globe, LoaderCircle } from "@lucide/vue";
import type { AgentCheckStep } from "@maalem/protocol";
import { computed, ref, watch } from "vue";
import FolderPicker from "./FolderPicker.vue";
import GettingStarted from "./GettingStarted.vue";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { until } from "@vueuse/core";
import { toast } from "vue-sonner";
import { canRecover, groupByProject } from "@/lib/history";
import { dismissWizard, markTested, testedAgents, wizardOpen } from "@/lib/onboarding";
import AgentIcon from "./AgentIcon.vue";
import { cn } from "@/lib/utils";
import { useMaalem } from "@/stores/maalem";
import { useI18n } from "vue-i18n";

/** First launch: an agent that works, the sessions it already kept here (which make the workspace and add the repositories), or a workspace and a repository by hand, then the first steps. */
const store = useMaalem();
const { t } = useI18n();
type StepId = "agent" | "sessions" | "workspace" | "repo" | "ready";
// an agent that keeps no history has nothing to recover
const ORDER = computed<StepId[]>(() => ["agent", ...(hasHistory.value ? (["sessions"] as const) : []), "workspace", "repo", "ready"]);
const LABEL: Record<StepId, string> = { agent: "onboarding.stepAgent", sessions: "onboarding.stepSessions", workspace: "onboarding.stepWorkspace", repo: "onboarding.stepRepo", ready: "onboarding.stepReady" };
// resume where the person left off
const step = ref<StepId>(store.wsRepos.length ? "ready" : store.workspace ? "repo" : testedAgents.value.length ? "workspace" : "agent");
const at = computed(() => ORDER.value.indexOf(step.value));

// ---- agent
const chosen = ref("");
const usable = computed(() => store.agents);
const hasHistory = computed(() => store.isAdmin && !!store.agents.find((a) => a.id === chosen.value)?.hasHistory);
watch(() => store.agents, (list) => { if (!chosen.value) chosen.value = list.find((a) => a.available && testedAgents.value.includes(a.id))?.id ?? list.find((a) => a.id === store.setting<string>("sessions.defaultAgent") && a.available)?.id ?? list.find((a) => a.available)?.id ?? list[0]?.id ?? ""; }, { immediate: true });
const full = ref(false);
const testing = ref(false);
const result = ref<{ agent: string; ok: boolean; steps: AgentCheckStep[]; reply?: string; error?: string } | null>(null);
const STEP_LABEL: Record<AgentCheckStep["id"], string> = { available: "onboarding.checkAvailable", start: "onboarding.checkStart", handshake: "onboarding.checkHandshake", session: "onboarding.checkSession", reply: "onboarding.checkReply" };
async function test() {
  if (!chosen.value || testing.value) return;
  testing.value = true;
  result.value = null;
  const agent = chosen.value;
  const r = await store.checkAgent(agent, full.value);
  testing.value = false;
  result.value = { agent, ...r };
  if (r.ok) {
    markTested(agent);
    store.setSetting("user", "sessions.defaultAgent", agent);
  }
}
// the agents may be known only after the wizard opened: the sessions come before the workspace, unless the person already went on
let moved = false;
watch(hasHistory, (h) => { if (h && !moved && step.value === "workspace") step.value = "sessions"; }, { immediate: true });
watch(step, () => (moved = true));
const passed = computed(() => testedAgents.value.includes(chosen.value));
function afterAgent() {
  step.value = hasHistory.value ? "sessions" : "workspace";
}

// ---- the sessions it already has here
const past = computed(() => store.externalSessions[chosen.value]);
const projects = computed(() => groupByProject((past.value?.sessions ?? []).filter(canRecover), store.repos));
const total = computed(() => projects.value.reduce((n, g) => n + g.sessions.length, 0));
const already = computed(() => (past.value?.sessions ?? []).filter((x) => x.kept).length);
const skipped = ref(new Set<string>()); // every project is taken unless unticked
const taken = computed(() => projects.value.filter((g) => !skipped.value.has(g.cwd)));
const takenCount = computed(() => taken.value.reduce((n, g) => n + g.sessions.length, 0));
const toggleProject = (cwd: string) => { const n = new Set(skipped.value); if (!n.delete(cwd)) n.add(cwd); skipped.value = n; };
const recovering = ref(false);
watch(step, (s) => { if (s === "sessions") store.loadHistory(chosen.value); }, { immediate: true });
async function recover() {
  recovering.value = true;
  try {
    const list = taken.value;
    if (!store.workspace) {
      store.createWorkspace(name.value.trim() || t("onboarding.workspaceDefault"));
      await until(() => !!store.workspace || !store.connected).toBe(true, { timeout: 10_000 });
    }
    const ws = store.workspace;
    if (!ws) return void toast.error(t("onboarding.noWorkspaceMade"));
    for (const g of list) if (g.root) store.addWorkspaceRepo(ws.id, { path: g.root }); else if (g.repoId) store.addWorkspaceRepo(ws.id, { repoId: g.repoId });
    const out = await store.recover(chosen.value, list.flatMap((g) => g.sessions.map((s) => ({ id: s.id, workspaceId: ws.id }))));
    if (out.error) return void toast.error(out.error);
    if (out.failed.length) toast.error(t("recover.failed", { count: out.failed.length }, out.failed.length));
    step.value = store.wsRepos.length ? "ready" : "repo";
  } finally {
    recovering.value = false;
  }
}

// ---- workspace
const name = ref("");
function createWs() {
  if (name.value.trim()) store.createWorkspace(name.value.trim());
}
watch(() => store.workspace, (w) => { if (w && step.value === "workspace") step.value = "repo"; });

// ---- repository
const tab = ref<"local" | "remote">("local");
const picking = ref(false);
const path = ref("");
const url = ref("");
const cloning = ref(false);
const cloneError = ref("");
function addLocal(p?: string) {
  const v = (p ?? path.value).trim();
  if (store.workspace && v) store.addWorkspaceRepo(store.workspace.id, { path: v });
  path.value = "";
}
async function clone() {
  if (!store.workspace || !url.value.trim() || cloning.value) return;
  cloning.value = true;
  cloneError.value = "";
  const r = await store.cloneRepo(url.value.trim(), store.workspace.id);
  cloning.value = false;
  if (r.error) cloneError.value = r.error;
  else url.value = "";
}
watch(() => store.wsRepos.length, (n) => { if (n && step.value === "repo") step.value = "ready"; });

function skip() {
  dismissWizard();
  wizardOpen.value = false;
}
</script>

<template>
  <div class="h-full overflow-y-auto">
    <FolderPicker v-if="picking" @pick="(p) => ((picking = false), addLocal(p))" @close="picking = false" />
    <div class="mx-auto flex w-full max-w-2xl flex-col gap-5 p-6">
      <header class="flex flex-col gap-3">
        <div class="flex items-center gap-2"><Boxes class="size-6 text-muted-foreground" /><h1 class="text-xl font-semibold tracking-tight">{{ t("onboarding.welcome") }}</h1></div>
        <p class="text-sm text-muted-foreground">{{ t("onboarding.intro") }}</p>
        <ol class="flex items-center gap-2 text-xs" :aria-label="t('onboarding.progress')">
          <li v-for="(s, i) in ORDER" :key="s" :aria-current="step === s ? 'step' : undefined" :class="cn('flex items-center gap-1.5 rounded-full border px-2.5 py-1', step === s ? 'border-primary text-foreground' : i < at ? 'text-emerald-300' : 'text-muted-foreground')">
            <Check v-if="i < at" class="size-3" /><span v-else class="tabular-nums">{{ i + 1 }}</span>{{ t(LABEL[s]) }}
          </li>
        </ol>
      </header>

      <!-- 1. agent -->
      <section v-if="step === 'agent'" class="flex flex-col gap-3" :aria-label="t('onboarding.chooseAgentLabel')">
        <h2 class="text-base font-medium">{{ t("onboarding.chooseAgent") }}</h2>
        <p class="text-sm text-muted-foreground">{{ t("onboarding.agentIs") }}</p>
        <p v-if="!usable.length" class="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-200">{{ t("onboarding.noAgent") }}</p>
        <div class="flex flex-col gap-2" role="radiogroup" :aria-label="t('onboarding.agents')">
          <label v-for="a in usable" :key="a.id" :class="cn('flex cursor-pointer items-start gap-3 rounded-lg border p-3', chosen === a.id && 'border-primary bg-primary/5', !a.available && 'opacity-80')">
            <input v-model="chosen" type="radio" name="agent" :value="a.id" class="mt-1" @change="result = null" />
            <span class="min-w-0 flex-1">
              <span class="flex items-center gap-2 text-sm font-medium"><AgentIcon :agent="a.id" />{{ a.label }}
                <span v-if="testedAgents.includes(a.id)" class="rounded bg-emerald-500/15 px-1.5 text-[0.625rem] font-normal text-emerald-300">{{ t("onboarding.tested") }}</span>
                <span v-else-if="!a.available" class="rounded bg-amber-500/15 px-1.5 text-[0.625rem] font-normal text-amber-300">{{ t("onboarding.unavailable") }}</span>
              </span>
              <span v-if="a.description" class="block text-[0.8125rem] text-muted-foreground">{{ a.description }}</span>
              <span v-if="!a.available && a.reason" class="block text-[0.8125rem] text-amber-300">{{ a.reason }}</span>
            </span>
          </label>
        </div>

        <div v-if="chosen" class="flex flex-col gap-2 rounded-lg border p-3">
          <div class="flex flex-wrap items-center gap-3">
            <Button :disabled="testing || !store.isAdmin" @click="test"><LoaderCircle v-if="testing" class="size-4 animate-spin" />{{ testing ? t("onboarding.testing") : passed ? t("onboarding.testAgain") : t("onboarding.testAgent") }}</Button>
            <label class="flex items-center gap-2 text-[0.8125rem] text-muted-foreground"><input v-model="full" type="checkbox" />{{ t("onboarding.fullTest") }}</label>
          </div>
          <ul v-if="result && result.agent === chosen" class="flex flex-col gap-1 text-sm" aria-live="polite">
            <li v-for="s in result.steps" :key="s.id" class="flex items-start gap-2">
              <Check v-if="s.ok" class="mt-0.5 size-4 shrink-0 text-emerald-400" /><CircleAlert v-else class="mt-0.5 size-4 shrink-0 text-red-400" />
              <span><span :class="cn(!s.ok && 'text-red-300')">{{ t(STEP_LABEL[s.id]) }}</span><span v-if="s.detail" class="text-muted-foreground"> · {{ s.detail }}</span></span>
            </li>
            <li v-if="result.error" class="flex items-start gap-2 text-red-300"><CircleAlert class="mt-0.5 size-4 shrink-0" />{{ result.error }}</li>
            <li v-if="result.reply" class="pl-6 text-[0.8125rem] text-muted-foreground">{{ t("onboarding.agentReply", { reply: result.reply }) }}</li>
            <li v-if="result.ok" class="pl-6 text-[0.8125rem] text-emerald-300">{{ t("onboarding.agentWorks") }}</li>
            <li v-else class="pl-6 text-[0.8125rem] text-muted-foreground">{{ t("onboarding.fixRed") }}</li>
          </ul>
          <p v-if="!store.isAdmin" class="text-[0.8125rem] text-muted-foreground">{{ t("onboarding.adminOnlyTest") }}</p>
        </div>
        <footer class="flex items-center justify-between">
          <Button variant="ghost" size="sm" @click="skip">{{ t("onboarding.skip") }}</Button>
          <Button :disabled="!passed" @click="afterAgent">{{ t("onboarding.continue") }}</Button>
        </footer>
        <button v-if="!passed && chosen" type="button" class="self-end text-xs text-muted-foreground underline" @click="afterAgent">{{ t("onboarding.continueUntested") }}</button>
      </section>

      <!-- 2. the sessions the agent already has here -->
      <section v-else-if="step === 'sessions'" class="flex flex-col gap-3" :aria-label="t('onboarding.stepSessions')">
        <h2 class="text-base font-medium">{{ past?.loading && !total ? t("onboarding.lookingForSessions") : total ? t("onboarding.found", { sessions: t("claudeSessions.sessionsCount", { count: total }, total), projects: t("claudeSessions.projectsCount", { count: projects.length }, projects.length) }) : already ? t("onboarding.allRecovered", { count: already }, already) : t("onboarding.foundNone") }}</h2>
        <p v-if="past?.error" class="text-sm text-red-300" role="alert">{{ past.error }}</p>
        <LoaderCircle v-if="past?.loading && !total" class="size-5 animate-spin text-muted-foreground" />
        <template v-else-if="total">
          <p class="text-sm text-muted-foreground">{{ t("onboarding.recoverIs") }}</p>
          <ul class="max-h-80 divide-y overflow-y-auto rounded-lg border">
            <li v-for="g in projects" :key="g.cwd"><label class="flex cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-accent/40">
              <input type="checkbox" class="size-4 shrink-0 accent-primary" :checked="!skipped.has(g.cwd)" :disabled="recovering" @change="toggleProject(g.cwd)" />
              <span class="shrink-0 font-medium">{{ g.name }}</span><span class="min-w-0 flex-1 truncate text-xs text-muted-foreground" :title="g.cwd">{{ g.repoId || g.root ? g.cwd : t("recover.noRepository") }}</span>
              <span class="shrink-0 text-xs tabular-nums text-muted-foreground">{{ g.sessions.length }}</span>
            </label></li>
          </ul>
          <Input v-if="!store.workspace" v-model="name" :placeholder="t('onboarding.workspaceDefault')" :aria-label="t('onboarding.workspaceName')" :disabled="recovering" />
        </template>
        <footer class="flex items-center justify-between">
          <Button variant="ghost" size="sm" :disabled="recovering" @click="step = 'agent'">{{ t("onboarding.back") }}</Button>
          <div class="flex items-center gap-2">
            <Button variant="ghost" size="sm" :disabled="recovering" @click="step = store.workspace ? 'repo' : 'workspace'">{{ total ? t("onboarding.later") : t("onboarding.continue") }}</Button>
            <Button v-if="total" :disabled="!takenCount || recovering" @click="recover"><LoaderCircle v-if="recovering" class="size-4 animate-spin" />{{ store.keeping ? t("recover.progress", { done: store.keeping.done, total: store.keeping.total }) : t("onboarding.recoverCount", { count: takenCount }, takenCount) }}</Button>
          </div>
        </footer>
      </section>

      <!-- 3. workspace -->
      <section v-else-if="step === 'workspace'" class="flex flex-col gap-3" :aria-label="t('onboarding.createWorkspaceLabel')">
        <h2 class="text-base font-medium">{{ t("onboarding.createWorkspace") }}</h2>
        <p class="text-sm text-muted-foreground">{{ t("onboarding.workspaceIs") }}</p>
        <form v-if="store.isAdmin" class="flex gap-2" @submit.prevent="createWs">
          <Input v-model="name" autofocus :placeholder="t('onboarding.workspaceNamePlaceholder')" :aria-label="t('onboarding.workspaceName')" />
          <Button type="submit" :disabled="!name.trim()">{{ t("onboarding.create") }}</Button>
        </form>
        <p v-else class="text-sm">{{ t("onboarding.askAdmin") }}</p>
        <footer class="flex justify-between"><Button variant="ghost" size="sm" @click="step = hasHistory ? 'sessions' : 'agent'">{{ t("onboarding.back") }}</Button><Button variant="ghost" size="sm" @click="skip">{{ t("onboarding.skip") }}</Button></footer>
      </section>

      <!-- 4. repository -->
      <section v-else-if="step === 'repo'" class="flex flex-col gap-3" :aria-label="t('onboarding.addRepoLabel')">
        <h2 class="text-base font-medium">{{ t("onboarding.addRepo", { name: store.workspace?.name ?? "" }) }}</h2>
        <p class="text-sm text-muted-foreground">{{ t("onboarding.repoIs") }}</p>
        <div class="flex gap-1" role="tablist" :aria-label="t('onboarding.repoOrigin')">
          <button type="button" role="tab" :aria-selected="tab === 'local'" :class="cn('flex h-8 items-center gap-1.5 rounded-md border px-3 text-sm', tab === 'local' ? 'border-primary bg-primary/5' : 'text-muted-foreground')" @click="tab = 'local'"><FolderOpen class="size-4" />{{ t("onboarding.localFolder") }}</button>
          <button type="button" role="tab" :aria-selected="tab === 'remote'" :class="cn('flex h-8 items-center gap-1.5 rounded-md border px-3 text-sm', tab === 'remote' ? 'border-primary bg-primary/5' : 'text-muted-foreground')" @click="tab = 'remote'"><Globe class="size-4" />{{ t("onboarding.remoteRepo") }}</button>
        </div>

        <div v-if="tab === 'local'" class="flex flex-col gap-2">
          <div class="flex gap-2">
            <Button variant="outline" @click="picking = true"><FolderOpen class="size-4" />{{ t("onboarding.browse") }}</Button>
            <form class="flex min-w-0 flex-1 gap-2" @submit.prevent="addLocal()">
              <Input v-model="path" :placeholder="t('onboarding.pathPlaceholder')" :aria-label="t('onboarding.repoPath')" class="font-mono" />
              <Button type="submit" :disabled="!path.trim()">{{ t("onboarding.add") }}</Button>
            </form>
          </div>
          <p class="text-[0.8125rem] text-muted-foreground">{{ t("onboarding.localNote") }}</p>
        </div>
        <div v-else class="flex flex-col gap-2">
          <form class="flex gap-2" @submit.prevent="clone">
            <Input v-model="url" :placeholder="t('onboarding.urlPlaceholder')" :aria-label="t('onboarding.repoUrl')" class="font-mono" :disabled="cloning" />
            <Button type="submit" :disabled="!url.trim() || cloning"><LoaderCircle v-if="cloning" class="size-4 animate-spin" /><GitBranch v-else class="size-4" />{{ cloning ? t("onboarding.cloning") : t("onboarding.clone") }}</Button>
          </form>
          <p v-if="cloneError" class="flex items-start gap-2 text-sm text-red-300" role="alert"><CircleAlert class="mt-0.5 size-4 shrink-0" />{{ cloneError }}</p>
          <p class="text-[0.8125rem] text-muted-foreground">{{ t("onboarding.cloneNote") }}</p>
        </div>
        <footer class="flex justify-between"><Button variant="ghost" size="sm" @click="step = 'workspace'">{{ t("onboarding.back") }}</Button><Button variant="ghost" size="sm" @click="skip">{{ t("onboarding.skip") }}</Button></footer>
      </section>

      <!-- 5. first steps -->
      <GettingStarted v-else embedded @done="dismissWizard" />
    </div>
  </div>
</template>
