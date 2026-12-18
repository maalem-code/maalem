<script setup lang="ts">
import { Boxes, Check, CircleAlert, FolderOpen, GitBranch, Globe, LoaderCircle } from "@lucide/vue";
import type { AgentCheckStep } from "@maalem/protocol";
import { computed, ref, watch } from "vue";
import FolderPicker from "./FolderPicker.vue";
import GettingStarted from "./GettingStarted.vue";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { dismissWizard, markTested, testedAgents, wizardOpen } from "@/lib/onboarding";
import AgentIcon from "./AgentIcon.vue";
import { cn } from "@/lib/utils";
import { useMaalem } from "@/stores/maalem";

/** First launch: an agent that works, a workspace, a repository (local folder or remote URL), then the first steps. */
const store = useMaalem();
type StepId = "agent" | "workspace" | "repo" | "ready";
const ORDER: StepId[] = ["agent", "workspace", "repo", "ready"];
const LABEL: Record<StepId, string> = { agent: "Agent", workspace: "Workspace", repo: "Dépôt", ready: "Premiers pas" };
// resume where the person left off
const step = ref<StepId>(store.wsRepos.length ? "ready" : store.workspace ? "repo" : testedAgents.value.length ? "workspace" : "agent");
const at = computed(() => ORDER.indexOf(step.value));

// ---- agent
const chosen = ref("");
const usable = computed(() => store.agents);
watch(() => store.agents, (list) => { if (!chosen.value) chosen.value = list.find((a) => a.available && testedAgents.value.includes(a.id))?.id ?? list.find((a) => a.id === store.setting<string>("sessions.defaultAgent") && a.available)?.id ?? list.find((a) => a.available)?.id ?? list[0]?.id ?? ""; }, { immediate: true });
const full = ref(false);
const testing = ref(false);
const result = ref<{ agent: string; ok: boolean; steps: AgentCheckStep[]; reply?: string; error?: string } | null>(null);
const STEP_LABEL: Record<AgentCheckStep["id"], string> = { available: "Installé sur cette machine", start: "Démarre", handshake: "Répond au protocole ACP", session: "Ouvre une session", reply: "Répond à un message" };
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
const passed = computed(() => testedAgents.value.includes(chosen.value));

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
        <div class="flex items-center gap-2"><Boxes class="size-6 text-muted-foreground" /><h1 class="text-xl font-semibold tracking-tight">Bienvenue dans Maalem</h1></div>
        <p class="text-sm text-muted-foreground">Maalem fait travailler des agents de code sous votre contrôle : vous relisez, commentez et décidez, sans écrire de code. Trois étapes pour commencer.</p>
        <ol class="flex items-center gap-2 text-xs" aria-label="Progression">
          <li v-for="(s, i) in ORDER" :key="s" :aria-current="step === s ? 'step' : undefined" :class="cn('flex items-center gap-1.5 rounded-full border px-2.5 py-1', step === s ? 'border-primary text-foreground' : i < at ? 'text-emerald-300' : 'text-muted-foreground')">
            <Check v-if="i < at" class="size-3" /><span v-else class="tabular-nums">{{ i + 1 }}</span>{{ LABEL[s] }}
          </li>
        </ol>
      </header>

      <!-- 1. agent -->
      <section v-if="step === 'agent'" class="flex flex-col gap-3" aria-label="Choisir un agent">
        <h2 class="text-base font-medium">Choisissez un agent</h2>
        <p class="text-sm text-muted-foreground">L'agent est le programme qui écrit le code. Maalem le lance sur cette machine : vérifions qu'il fonctionne avant d'aller plus loin.</p>
        <p v-if="!usable.length" class="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-200">Aucun agent n'est chargé. Activez une extension d'agent (Claude Code est fournie) ou déclarez-en un dans la configuration du daemon.</p>
        <div class="flex flex-col gap-2" role="radiogroup" aria-label="Agents">
          <label v-for="a in usable" :key="a.id" :class="cn('flex cursor-pointer items-start gap-3 rounded-lg border p-3', chosen === a.id && 'border-primary bg-primary/5', !a.available && 'opacity-80')">
            <input v-model="chosen" type="radio" name="agent" :value="a.id" class="mt-1" @change="result = null" />
            <span class="min-w-0 flex-1">
              <span class="flex items-center gap-2 text-sm font-medium"><AgentIcon :agent="a.id" />{{ a.label }}
                <span v-if="testedAgents.includes(a.id)" class="rounded bg-emerald-500/15 px-1.5 text-[10px] font-normal text-emerald-300">testé</span>
                <span v-else-if="!a.available" class="rounded bg-amber-500/15 px-1.5 text-[10px] font-normal text-amber-300">indisponible</span>
              </span>
              <span v-if="a.description" class="block text-[13px] text-muted-foreground">{{ a.description }}</span>
              <span v-if="!a.available && a.reason" class="block text-[13px] text-amber-300">{{ a.reason }}</span>
            </span>
          </label>
        </div>

        <div v-if="chosen" class="flex flex-col gap-2 rounded-lg border p-3">
          <div class="flex flex-wrap items-center gap-3">
            <Button :disabled="testing || !store.isAdmin" @click="test"><LoaderCircle v-if="testing" class="size-4 animate-spin" />{{ testing ? "Test en cours…" : passed ? "Tester à nouveau" : "Tester cet agent" }}</Button>
            <label class="flex items-center gap-2 text-[13px] text-muted-foreground"><input v-model="full" type="checkbox" />Essai complet : lui envoyer un court message (consomme un peu de quota)</label>
          </div>
          <ul v-if="result && result.agent === chosen" class="flex flex-col gap-1 text-sm" aria-live="polite">
            <li v-for="s in result.steps" :key="s.id" class="flex items-start gap-2">
              <Check v-if="s.ok" class="mt-0.5 size-4 shrink-0 text-emerald-400" /><CircleAlert v-else class="mt-0.5 size-4 shrink-0 text-red-400" />
              <span><span :class="cn(!s.ok && 'text-red-300')">{{ STEP_LABEL[s.id] }}</span><span v-if="s.detail" class="text-muted-foreground"> · {{ s.detail }}</span></span>
            </li>
            <li v-if="result.error" class="flex items-start gap-2 text-red-300"><CircleAlert class="mt-0.5 size-4 shrink-0" />{{ result.error }}</li>
            <li v-if="result.reply" class="pl-6 text-[13px] text-muted-foreground">Réponse de l'agent : « {{ result.reply }} »</li>
            <li v-if="result.ok" class="pl-6 text-[13px] text-emerald-300">Cet agent fonctionne : il sera proposé par défaut pour vos sessions.</li>
            <li v-else class="pl-6 text-[13px] text-muted-foreground">Corrigez le point en rouge (installation, connexion du compte), puis relancez le test.</li>
          </ul>
          <p v-if="!store.isAdmin" class="text-[13px] text-muted-foreground">Seul un administrateur peut tester un agent.</p>
        </div>
        <footer class="flex items-center justify-between">
          <Button variant="ghost" size="sm" @click="skip">Passer l'assistant</Button>
          <Button :disabled="!passed" @click="step = 'workspace'">Continuer</Button>
        </footer>
        <button v-if="!passed && chosen" type="button" class="self-end text-xs text-muted-foreground underline" @click="step = 'workspace'">Continuer sans test</button>
      </section>

      <!-- 2. workspace -->
      <section v-else-if="step === 'workspace'" class="flex flex-col gap-3" aria-label="Créer un workspace">
        <h2 class="text-base font-medium">Créez un workspace</h2>
        <p class="text-sm text-muted-foreground">Un workspace regroupe les dépôts d'un même projet (par exemple le back et le front). Les sessions et les tâches lui appartiennent ; vous pouvez en créer d'autres plus tard.</p>
        <form v-if="store.isAdmin" class="flex gap-2" @submit.prevent="createWs">
          <Input v-model="name" autofocus placeholder="Nom du workspace (ex. Mon produit)" aria-label="Nom du workspace" />
          <Button type="submit" :disabled="!name.trim()">Créer</Button>
        </form>
        <p v-else class="text-sm">Demandez à un administrateur de créer un workspace.</p>
        <footer class="flex justify-between"><Button variant="ghost" size="sm" @click="step = 'agent'">Retour</Button><Button variant="ghost" size="sm" @click="skip">Passer l'assistant</Button></footer>
      </section>

      <!-- 3. repository -->
      <section v-else-if="step === 'repo'" class="flex flex-col gap-3" aria-label="Ajouter un dépôt">
        <h2 class="text-base font-medium">Ajoutez un dépôt à « {{ store.workspace?.name }} »</h2>
        <p class="text-sm text-muted-foreground">Un dossier git de cette machine, ou un dépôt distant que Maalem clonera pour vous. Le dépôt doit avoir au moins un commit.</p>
        <div class="flex gap-1" role="tablist" aria-label="Origine du dépôt">
          <button type="button" role="tab" :aria-selected="tab === 'local'" :class="cn('flex h-8 items-center gap-1.5 rounded-md border px-3 text-sm', tab === 'local' ? 'border-primary bg-primary/5' : 'text-muted-foreground')" @click="tab = 'local'"><FolderOpen class="size-4" />Dossier local</button>
          <button type="button" role="tab" :aria-selected="tab === 'remote'" :class="cn('flex h-8 items-center gap-1.5 rounded-md border px-3 text-sm', tab === 'remote' ? 'border-primary bg-primary/5' : 'text-muted-foreground')" @click="tab = 'remote'"><Globe class="size-4" />Dépôt distant</button>
        </div>

        <div v-if="tab === 'local'" class="flex flex-col gap-2">
          <div class="flex gap-2">
            <Button variant="outline" @click="picking = true"><FolderOpen class="size-4" />Parcourir…</Button>
            <form class="flex min-w-0 flex-1 gap-2" @submit.prevent="addLocal()">
              <Input v-model="path" placeholder="/chemin/vers/le/dépôt" aria-label="Chemin du dépôt" class="font-mono" />
              <Button type="submit" :disabled="!path.trim()">Ajouter</Button>
            </form>
          </div>
          <p class="text-[13px] text-muted-foreground">Les dossiers sont ceux de la machine où tourne le daemon. Maalem n'altère pas ce dossier : chaque session travaille dans un worktree à côté.</p>
        </div>
        <div v-else class="flex flex-col gap-2">
          <form class="flex gap-2" @submit.prevent="clone">
            <Input v-model="url" placeholder="https://github.com/organisation/depot.git ou git@github.com:organisation/depot.git" aria-label="URL du dépôt" class="font-mono" :disabled="cloning" />
            <Button type="submit" :disabled="!url.trim() || cloning"><LoaderCircle v-if="cloning" class="size-4 animate-spin" /><GitBranch v-else class="size-4" />{{ cloning ? "Clonage…" : "Cloner" }}</Button>
          </form>
          <p v-if="cloneError" class="flex items-start gap-2 text-sm text-red-300" role="alert"><CircleAlert class="mt-0.5 size-4 shrink-0" />{{ cloneError }}</p>
          <p class="text-[13px] text-muted-foreground">Le clonage se fait sur la machine du daemon, dans son dossier de données. Un dépôt public passe en https ; un dépôt privé demande une clé SSH déjà configurée pour l'utilisateur du daemon (ou un gestionnaire d'identifiants git) : Maalem ne demande jamais de mot de passe.</p>
        </div>
        <footer class="flex justify-between"><Button variant="ghost" size="sm" @click="step = 'workspace'">Retour</Button><Button variant="ghost" size="sm" @click="skip">Passer l'assistant</Button></footer>
      </section>

      <!-- 4. first steps -->
      <GettingStarted v-else embedded @done="dismissWizard" />
    </div>
  </div>
</template>
