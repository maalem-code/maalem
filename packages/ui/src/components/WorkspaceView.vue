<script setup lang="ts">
import { FolderGit2, FolderOpen, Plus, Trash2, X } from "@lucide/vue";
import { computed, ref, watch } from "vue";
import { describeRule, INPUT_PLACEHOLDER as PLACEHOLDER, recipeAsksInput, TOOL_KINDS, TOOL_LABEL_FR, type RuleAction, type RuleScope, type ToolKind } from "@maalem/protocol";
import FolderPicker from "./FolderPicker.vue";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useMaalem } from "@/stores/maalem";

const store = useMaalem();
const ws = computed(() => store.workspace);
const name = ref("");
const picking = ref(false);
const path = ref("");
const confirmDelete = ref(false);
watch(ws, (w) => (name.value = w?.name ?? ""), { immediate: true });

const available = computed(() => store.repos.filter((r) => !ws.value?.repoIds.includes(r.id)));
const sessionsOf = (repoId: string) => store.wsSessions.filter((s) => s.mounts.some((m) => m.repoId === repoId)).length;
const usage = computed(() => store.wsSessions.length + store.wsTasks.length);

const rule = ref<{ tool: ToolKind | "*"; scope: RuleScope; action: RuleAction }>({ tool: "read", scope: "worktree", action: "allow" });
const TOOL_LABEL = TOOL_LABEL_FR;
const recipe = ref({ name: "", description: "", agent: "", model: "", mode: "", prompt: "", taskTitle: "" });
const recipeOk = computed(() => !!recipe.value.name.trim() && !!(recipe.value.agent || recipe.value.model.trim() || recipe.value.mode.trim() || recipe.value.prompt.trim() || recipe.value.taskTitle.trim()));
function addRecipe() {
  if (!recipeOk.value) return;
  const r = recipe.value;
  store.addRecipe({ name: r.name.trim(), ...(r.description.trim() ? { description: r.description.trim() } : {}), ...(r.agent ? { agent: r.agent } : {}), ...(r.model.trim() ? { model: r.model.trim() } : {}), ...(r.mode.trim() ? { mode: r.mode.trim() } : {}), ...(r.prompt.trim() ? { prompt: r.prompt } : {}), ...(r.taskTitle.trim() ? { taskTitle: r.taskTitle.trim() } : {}) });
  recipe.value = { name: "", description: "", agent: "", model: "", mode: "", prompt: "", taskTitle: "" };
}
const agentLabel = (id: string) => store.agents.find((a) => a.id === id)?.label ?? id;
const check = ref({ name: "", command: "" });
function addCheck() {
  if (!check.value.name.trim() || !check.value.command.trim()) return;
  store.addCheck(check.value.name.trim(), check.value.command.trim());
  check.value = { name: "", command: "" };
}
function addRule() {
  store.addRule({ ...rule.value });
}

function rename() {
  const n = name.value.trim();
  if (ws.value && n && n !== ws.value.name) store.renameWorkspace(ws.value.id, n);
}
function addPath() {
  if (!ws.value || !path.value.trim()) return;
  store.addWorkspaceRepo(ws.value.id, { path: path.value.trim() });
  path.value = "";
}
function picked(p: string) {
  picking.value = false;
  if (ws.value) store.addWorkspaceRepo(ws.value.id, { path: p });
}
</script>

<template>
  <div v-if="ws" class="h-full overflow-y-auto p-6">
    <FolderPicker v-if="picking" @pick="picked" @close="picking = false" />
    <div class="mx-auto flex max-w-3xl flex-col gap-5">
      <div class="flex items-center gap-2">
        <Input v-model="name" class="h-9 text-lg font-semibold" :disabled="!store.isAdmin" @blur="rename" @keydown.enter="($event.target as HTMLInputElement).blur()" />
      </div>
      <p class="text-sm text-muted-foreground">
        Un workspace regroupe les dépôts d'un même projet. Les sessions et les tâches s'y créent ; chaque session reçoit son propre worktree et sa branche par dépôt.
        Maalem ne modifie pas le dépôt d'origine, mais un agent n'est pas confiné à son worktree : il peut écrire ailleurs sur la machine.
      </p>

      <section class="flex flex-col gap-3">
        <h3 class="text-sm font-medium">Dépôts du workspace</h3>
        <p v-if="!ws.repoIds.length" class="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
          Aucun dépôt pour l'instant. Ajoutez-en un ou plusieurs (déjà commités) : une session pourra les modifier ensemble.
        </p>
        <ul class="flex flex-col gap-2">
          <li v-for="r in store.wsRepos" :key="r.id" class="flex items-center gap-3 rounded-lg border bg-card p-3">
            <FolderGit2 class="size-5 shrink-0 text-muted-foreground" />
            <div class="min-w-0 flex-1">
              <div class="font-mono text-sm">{{ r.name }}</div>
              <div class="truncate font-mono text-xs text-muted-foreground" :title="r.path">{{ r.path }}</div>
            </div>
                        <span class="text-xs text-muted-foreground">{{ sessionsOf(r.id) }} session(s)</span>
            <Button
              variant="ghost"
              size="icon"
              class="size-8"
              :disabled="sessionsOf(r.id) > 0 || !store.isAdmin"
              :title="!store.isAdmin ? 'Réservé aux administrateurs' : sessionsOf(r.id) ? 'Utilisé par une session' : 'Retirer du workspace'"
              @click="store.removeWorkspaceRepo(ws.id, r.id)"
            >
              <X class="size-4" />
            </Button>
          </li>
        </ul>

        <form v-if="store.isAdmin" class="flex gap-2" @submit.prevent="addPath">
          <Button type="button" size="sm" variant="outline" @click="picking = true"><FolderOpen class="size-4" /> Choisir un dossier…</Button>
          <Input v-model="path" placeholder="ou le chemin d'un dépôt git sur la machine du daemon" class="font-mono text-xs" />
          <Button type="submit" size="sm" :disabled="!path.trim()"><Plus class="size-4" /> Ajouter</Button>
        </form>
        <p v-else class="text-xs text-muted-foreground">Seuls les administrateurs modifient les dépôts d'un workspace.</p>

        <div v-if="store.isAdmin && available.length" class="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          Déjà connus de Maalem :
          <button v-for="r in available" :key="r.id" type="button" class="rounded border px-2 py-0.5 font-mono hover:bg-accent" :title="r.path" @click="store.addWorkspaceRepo(ws.id, { repoId: r.id })">
            + {{ r.name }}
          </button>
        </div>
      </section>

      <section class="flex flex-col gap-2" aria-label="Règles d'approbation">
        <h3 class="text-sm font-medium">Règles d'approbation</h3>
        <p class="text-xs text-muted-foreground">Une règle répond à la place de l'humain quand un agent de ce workspace demande une autorisation. Refuser l'emporte sur demander, qui l'emporte sur autoriser ; sans règle applicable, c'est vous qu'on interroge. « Dans le worktree » ne s'applique que si tous les fichiers visés sont dans le worktree de la session.</p>
        <ul v-if="store.wsRules.length" class="divide-y rounded-lg border">
          <li v-for="r in store.wsRules" :key="r.id" class="flex items-center gap-2 px-3 py-1.5 text-sm">
            <span :class="r.action === 'allow' ? 'text-emerald-400' : r.action === 'deny' ? 'text-red-400' : 'text-amber-300'">●</span>
            <span class="flex-1">{{ describeRule(r) }}</span>
            <span v-if="r.createdBy" class="text-xs text-muted-foreground">{{ store.userName(r.createdBy) }}</span>
            <Button v-if="store.isAdmin" size="sm" variant="ghost" title="Supprimer la règle" @click="store.deleteRule(r.id)"><X class="size-4" /></Button>
          </li>
        </ul>
        <p v-else class="text-xs text-muted-foreground">Aucune règle : toutes les demandes vous sont posées.</p>
        <form v-if="store.isAdmin" class="flex flex-wrap items-center gap-2 text-sm" @submit.prevent="addRule">
          <select v-model="rule.action" class="h-8 rounded-md border bg-background px-2" aria-label="Action"><option value="allow">Toujours autoriser</option><option value="ask">Toujours demander</option><option value="deny">Toujours refuser</option></select>
          <select v-model="rule.tool" class="h-8 rounded-md border bg-background px-2" aria-label="Outil"><option v-for="k in ['*', ...TOOL_KINDS]" :key="k" :value="k">{{ TOOL_LABEL[k] }}</option></select>
          <select v-model="rule.scope" class="h-8 rounded-md border bg-background px-2" aria-label="Portée"><option value="worktree">dans le worktree</option><option value="any">n'importe où</option></select>
          <Button size="sm" type="submit"><Plus class="size-4" /> Ajouter</Button>
        </form>
      </section>

      <section class="flex flex-col gap-2" aria-label="Recettes">
        <h3 class="text-sm font-medium">Recettes</h3>
        <p class="text-xs text-muted-foreground">Des points de départ nommés pour les sessions de ce workspace : agent, modèle, mode, consigne, et une tâche à ouvrir. Écrivez <code>{{ PLACEHOLDER }}</code> dans la consigne ou le titre pour demander une précision à chaque utilisation. Un admin les écrit, tout le monde les utilise depuis le formulaire de nouvelle session.</p>
        <ul v-if="store.wsRecipes.length" class="divide-y rounded-lg border">
          <li v-for="r in store.wsRecipes" :key="r.id" class="flex items-start gap-2 px-3 py-1.5 text-sm">
            <div class="min-w-0 flex-1">
              <p><span class="font-medium">{{ r.name }}</span> <span v-if="r.description" class="text-xs text-muted-foreground">· {{ r.description }}</span></p>
              <p class="truncate text-xs text-muted-foreground">{{ [r.agent && agentLabel(r.agent), r.model, r.mode && `mode ${r.mode}`, r.taskTitle && `tâche « ${r.taskTitle} »`, recipeAsksInput(r) && "demande une précision"].filter(Boolean).join(" · ") }}<template v-if="r.prompt"> · « {{ r.prompt }} »</template></p>
            </div>
            <Button v-if="store.isAdmin" size="sm" variant="ghost" title="Supprimer la recette" @click="store.deleteRecipe(r.id)"><X class="size-4" /></Button>
          </li>
        </ul>
        <p v-else class="text-xs text-muted-foreground">Aucune recette.</p>
        <form v-if="store.isAdmin" class="grid gap-2 text-sm" @submit.prevent="addRecipe">
          <div class="flex flex-wrap gap-2">
            <Input v-model="recipe.name" placeholder="Nom (Ajouter un endpoint)" class="h-8 w-56" />
            <Input v-model="recipe.description" placeholder="Description (optionnelle)" class="h-8 min-w-48 flex-1" />
          </div>
          <div class="flex flex-wrap gap-2">
            <select v-model="recipe.agent" class="h-8 rounded-md border bg-background px-2 text-xs"><option value="">Agent par défaut</option><option v-for="a in store.agents" :key="a.id" :value="a.id">{{ a.label }}</option></select>
            <Input v-model="recipe.model" placeholder="Modèle (option)" class="h-8 w-40 text-xs" />
            <Input v-model="recipe.mode" list="recipe-modes" placeholder="Mode (option)" class="h-8 w-40 text-xs" />
            <datalist id="recipe-modes"><option value="plan" /><option value="acceptEdits" /><option value="default" /></datalist>
            <Input v-model="recipe.taskTitle" placeholder="Tâche à ouvrir (option)" class="h-8 min-w-48 flex-1 text-xs" />
          </div>
          <textarea v-model="recipe.prompt" rows="2" class="rounded-md border bg-background px-3 py-2 text-xs" :placeholder="`Consigne initiale (option). Ex. : Ajoute l'endpoint ${PLACEHOLDER} avec ses tests.`" />
          <Button size="sm" type="submit" class="self-start" :disabled="!recipeOk"><Plus class="size-4" /> Ajouter la recette</Button>
        </form>
      </section>

      <section class="flex flex-col gap-2" aria-label="Vérifications">
        <h3 class="text-sm font-medium">Vérifications</h3>
        <p class="text-xs text-muted-foreground">Des commandes (tests, typecheck, lint…) lancées dans le worktree d'une session pour produire des preuves, visibles dans l'onglet Review. Elles s'exécutent sur la machine du daemon avec ses droits, et exécutent le code que l'agent a écrit : seul un admin les définit. « Lancer à la fin de chaque tour » et « exiger pour fusionner » se règlent dans les paramètres du workspace.</p>
        <ul v-if="store.wsChecks.length" class="divide-y rounded-lg border">
          <li v-for="c in store.wsChecks" :key="c.id" class="flex items-center gap-2 px-3 py-1.5 text-sm">
            <span class="font-medium">{{ c.name }}</span>
            <code class="min-w-0 flex-1 truncate text-xs text-muted-foreground">{{ c.command }}</code>
            <Button v-if="store.isAdmin" size="sm" variant="ghost" title="Supprimer la vérification" @click="store.deleteCheck(c.id)"><X class="size-4" /></Button>
          </li>
        </ul>
        <p v-else class="text-xs text-muted-foreground">Aucune vérification définie.</p>
        <form v-if="store.isAdmin" class="flex flex-wrap items-center gap-2 text-sm" @submit.prevent="addCheck">
          <Input v-model="check.name" placeholder="Nom (tests)" class="h-8 w-36" />
          <Input v-model="check.command" placeholder="Commande (bun test)" class="h-8 min-w-48 flex-1 font-mono text-xs" />
          <Button size="sm" type="submit" :disabled="!check.name.trim() || !check.command.trim()"><Plus class="size-4" /> Ajouter</Button>
        </form>
      </section>

      <div v-if="ws.repoIds.length" class="rounded-lg border bg-card p-4 text-sm">
        Prêt : <Button size="sm" class="ml-2" @click="store.view = { kind: 'session' }"><Plus class="size-4" /> Créer une session</Button>
        <span class="ml-2 text-xs text-muted-foreground">(formulaire en bas de la barre latérale)</span>
      </div>

      <section v-if="store.isAdmin" class="flex items-center gap-2 border-t pt-4">
        <template v-if="!confirmDelete">
          <Button size="sm" variant="ghost" class="text-destructive" :disabled="usage > 0" :title="usage ? 'Ce workspace contient des sessions ou des tâches' : ''" @click="confirmDelete = true">
            <Trash2 class="size-4" /> Supprimer ce workspace
          </Button>
        </template>
        <template v-else>
          <span class="text-sm">Supprimer « {{ ws.name }} » ? Les dépôts restent sur le disque.</span>
          <Button size="sm" variant="destructive" @click="(store.deleteWorkspace(ws.id), (confirmDelete = false))">Supprimer</Button>
          <Button size="sm" variant="ghost" @click="confirmDelete = false">Annuler</Button>
        </template>
      </section>
    </div>
  </div>
</template>
