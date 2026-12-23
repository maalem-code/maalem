<script setup lang="ts">
import SelectMenu from "./SelectMenu.vue";
import PageShell from "./PageShell.vue";
import AgentSelect from "./AgentSelect.vue";
import { FolderGit2, FolderOpen, Plus, Trash2, X } from "@lucide/vue";
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { allPreviewEntries } from "@/lib/preview";
import { enabledPreviewKeys } from "@/lib/previewtabs";
import { describeRule, toolLabel } from "@/lib/protocolText";
import { INPUT_PLACEHOLDER as PLACEHOLDER, recipeAsksInput, TOOL_KINDS, type RuleAction, type RuleScope, type ToolKind } from "@maalem/protocol";
import FolderPicker from "./FolderPicker.vue";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useMaalem } from "@/stores/maalem";

const { t } = useI18n();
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

const enabledKeys = computed(() => enabledPreviewKeys(store.setting<string>("preview.tabs"), allPreviewEntries.value.map((e) => e.key)));
function togglePreview(key: string) {
  const all = allPreviewEntries.value.map((e) => e.key);
  const next = enabledKeys.value.includes(key) ? enabledKeys.value.filter((k) => k !== key) : all.filter((k) => k === key || enabledKeys.value.includes(k));
  store.setSetting("workspace", "preview.tabs", next.length === all.length ? null : next.join(","));
}
</script>

<template>
  <PageShell v-if="ws">
    <template #title>
      <Input v-model="name" class="-ml-2 h-8 min-w-0 max-w-md flex-1 border-transparent bg-transparent px-2 text-base font-semibold shadow-none dark:bg-transparent hover:border-input focus-visible:border-input" :disabled="!store.isAdmin" @blur="rename" @keydown.enter="($event.target as HTMLInputElement).blur()" />
    </template>
    <FolderPicker v-if="picking" @pick="picked" @close="picking = false" />

      <section class="flex flex-col gap-3">
        <h3 class="text-sm font-medium">{{ t("workspaceView.reposTitle") }}</h3>
        <p v-if="!ws.repoIds.length" class="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
          {{ t("workspaceView.noRepos") }}
        </p>
        <ul class="flex flex-col gap-2">
          <li v-for="r in store.wsRepos" :key="r.id" class="flex items-center gap-3 rounded-lg border bg-card p-3">
            <FolderGit2 class="size-5 shrink-0 text-muted-foreground" />
            <div class="min-w-0 flex-1">
              <div class="font-mono text-sm">{{ r.name }}</div>
              <div class="truncate font-mono text-xs text-muted-foreground" :title="r.path">{{ r.path }}</div>
            </div>
            <span class="text-xs text-muted-foreground">{{ t("workspaceView.sessionsCount", { count: sessionsOf(r.id) }, sessionsOf(r.id)) }}</span>
            <Button
              variant="ghost"
              size="icon"
              class="size-8"
              :disabled="sessionsOf(r.id) > 0 || !store.isAdmin"
              :title="!store.isAdmin ? t('workspaceView.adminOnly') : sessionsOf(r.id) ? t('workspaceView.usedBySession') : t('workspaceView.removeRepo')"
              @click="store.removeWorkspaceRepo(ws.id, r.id)"
            >
              <X class="size-4" />
            </Button>
          </li>
        </ul>

        <form v-if="store.isAdmin" class="flex gap-2" @submit.prevent="addPath">
          <Button type="button" size="sm" variant="outline" @click="picking = true"><FolderOpen class="size-4" /> {{ t("workspaceView.pickFolder") }}</Button>
          <Input v-model="path" :placeholder="t('workspaceView.pathPlaceholder')" class="font-mono text-xs" />
          <Button type="submit" size="sm" :disabled="!path.trim()"><Plus class="size-4" /> {{ t("workspaceView.add") }}</Button>
        </form>
        <p v-else class="text-xs text-muted-foreground">{{ t("workspaceView.adminsOnlyRepos") }}</p>

        <div v-if="store.isAdmin && available.length" class="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          {{ t("workspaceView.known") }}
          <button v-for="r in available" :key="r.id" type="button" class="rounded border px-2 py-0.5 font-mono hover:bg-accent" :title="r.path" @click="store.addWorkspaceRepo(ws.id, { repoId: r.id })">
            + {{ r.name }}
          </button>
        </div>
      </section>

      <section class="flex flex-col gap-2" :aria-label="t('workspaceView.previewTitle')">
        <h3 class="text-sm font-medium">{{ t("workspaceView.previewTitle") }}</h3>
        <p class="text-xs text-muted-foreground">{{ t("workspaceView.previewHint") }}</p>
        <div class="flex flex-wrap gap-x-4 gap-y-1 text-sm">
          <label v-for="e in allPreviewEntries" :key="e.key" class="flex items-center gap-1.5" :title="enabledKeys.length === 1 && enabledKeys.includes(e.key) ? t('workspaceView.previewLast') : undefined">
            <input type="checkbox" :checked="enabledKeys.includes(e.key)" :disabled="!store.isAdmin || (enabledKeys.length === 1 && enabledKeys.includes(e.key))" @change="togglePreview(e.key)" />
            {{ e.label }}
          </label>
        </div>
      </section>

      <section class="flex flex-col gap-2" :aria-label="t('workspaceView.rulesTitle')">
        <h3 class="text-sm font-medium">{{ t("workspaceView.rulesTitle") }}</h3>
        <p class="text-xs text-muted-foreground">{{ t("workspaceView.rulesHelp") }}</p>
        <ul v-if="store.wsRules.length" class="divide-y rounded-lg border">
          <li v-for="r in store.wsRules" :key="r.id" class="flex items-center gap-2 px-3 py-1.5 text-sm">
            <span :class="r.action === 'allow' ? 'text-emerald-400' : r.action === 'deny' ? 'text-red-400' : 'text-amber-300'">●</span>
            <span class="flex-1">{{ describeRule(r) }}</span>
            <span v-if="r.createdBy" class="text-xs text-muted-foreground">{{ store.userName(r.createdBy) }}</span>
            <Button v-if="store.isAdmin" size="sm" variant="ghost" :title="t('workspaceView.deleteRule')" @click="store.deleteRule(r.id)"><X class="size-4" /></Button>
          </li>
        </ul>
        <p v-else class="text-xs text-muted-foreground">{{ t("workspaceView.noRules") }}</p>
        <form v-if="store.isAdmin" class="flex flex-wrap items-center gap-2 text-sm" @submit.prevent="addRule">
          <SelectMenu :model-value="rule.action" class="text-sm" :label="t('workspaceView.actionLabel')" :options="(['allow', 'ask', 'deny'] as const).map((a) => ({ value: a, label: t(`workspaceView.${a}`) }))" @update:model-value="rule.action = $event as typeof rule.action" />
          <SelectMenu :model-value="rule.tool" class="text-sm" :label="t('workspaceView.toolLabel')" :options="['*', ...TOOL_KINDS].map((k) => ({ value: k, label: toolLabel(k as ToolKind) }))" @update:model-value="rule.tool = $event as typeof rule.tool" />
          <SelectMenu :model-value="rule.scope" class="text-sm" :label="t('workspaceView.scopeLabel')" :options="[{ value: 'worktree', label: t('workspaceView.scopeWorktree') }, { value: 'any', label: t('workspaceView.scopeAny') }]" @update:model-value="rule.scope = $event as typeof rule.scope" />
          <Button size="sm" type="submit"><Plus class="size-4" /> {{ t("workspaceView.add") }}</Button>
        </form>
      </section>

      <section class="flex flex-col gap-2" :aria-label="t('workspaceView.recipesTitle')">
        <h3 class="text-sm font-medium">{{ t("workspaceView.recipesTitle") }}</h3>
        <i18n-t keypath="workspaceView.recipesHelp" tag="p" class="text-xs text-muted-foreground"><template #placeholder><code>{{ PLACEHOLDER }}</code></template></i18n-t>
        <ul v-if="store.wsRecipes.length" class="divide-y rounded-lg border">
          <li v-for="r in store.wsRecipes" :key="r.id" class="flex items-start gap-2 px-3 py-1.5 text-sm">
            <div class="min-w-0 flex-1">
              <p><span class="font-medium">{{ r.name }}</span> <span v-if="r.description" class="text-xs text-muted-foreground">· {{ r.description }}</span></p>
              <p class="truncate text-xs text-muted-foreground">{{ [r.agent && agentLabel(r.agent), r.model, r.mode && t("workspaceView.recipeMode", { mode: r.mode }), r.taskTitle && t("workspaceView.recipeTask", { title: r.taskTitle }), recipeAsksInput(r) && t("workspaceView.recipeAsksInput")].filter(Boolean).join(" · ") }}<template v-if="r.prompt"> · « {{ r.prompt }} »</template></p>
            </div>
            <Button v-if="store.isAdmin" size="sm" variant="ghost" :title="t('workspaceView.deleteRecipe')" @click="store.deleteRecipe(r.id)"><X class="size-4" /></Button>
          </li>
        </ul>
        <p v-else class="text-xs text-muted-foreground">{{ t("workspaceView.noRecipes") }}</p>
        <form v-if="store.isAdmin" class="grid gap-2 text-sm" @submit.prevent="addRecipe">
          <div class="flex flex-wrap gap-2">
            <Input v-model="recipe.name" :placeholder="t('workspaceView.recipeName')" class="h-8 w-56" />
            <Input v-model="recipe.description" :placeholder="t('workspaceView.recipeDescription')" class="h-8 min-w-48 flex-1" />
          </div>
          <div class="flex flex-wrap gap-2">
            <AgentSelect v-model="recipe.agent" :agents="store.agents" :empty="t('workspaceView.defaultAgent')" class="w-44" />
            <Input v-model="recipe.model" :placeholder="t('workspaceView.recipeModel')" class="h-8 w-40 text-xs" />
            <Input v-model="recipe.mode" list="recipe-modes" :placeholder="t('workspaceView.recipeModeField')" class="h-8 w-40 text-xs" />
            <datalist id="recipe-modes"><option value="plan" /><option value="acceptEdits" /><option value="default" /></datalist>
            <Input v-model="recipe.taskTitle" :placeholder="t('workspaceView.recipeTaskField')" class="h-8 min-w-48 flex-1 text-xs" />
          </div>
          <textarea v-model="recipe.prompt" rows="2" class="rounded-md border bg-background px-3 py-2 text-xs" :placeholder="t('workspaceView.recipePrompt', { placeholder: PLACEHOLDER })" />
          <Button size="sm" type="submit" class="self-start" :disabled="!recipeOk"><Plus class="size-4" /> {{ t("workspaceView.addRecipe") }}</Button>
        </form>
      </section>

      <section class="flex flex-col gap-2" :aria-label="t('workspaceView.checksTitle')">
        <h3 class="text-sm font-medium">{{ t("workspaceView.checksTitle") }}</h3>
        <p class="text-xs text-muted-foreground">{{ t("workspaceView.checksHelp") }}</p>
        <ul v-if="store.wsChecks.length" class="divide-y rounded-lg border">
          <li v-for="c in store.wsChecks" :key="c.id" class="flex items-center gap-2 px-3 py-1.5 text-sm">
            <span class="font-medium">{{ c.name }}</span>
            <code class="min-w-0 flex-1 truncate text-xs text-muted-foreground">{{ c.command }}</code>
            <Button v-if="store.isAdmin" size="sm" variant="ghost" :title="t('workspaceView.deleteCheck')" @click="store.deleteCheck(c.id)"><X class="size-4" /></Button>
          </li>
        </ul>
        <p v-else class="text-xs text-muted-foreground">{{ t("workspaceView.noChecks") }}</p>
        <form v-if="store.isAdmin" class="flex flex-wrap items-center gap-2 text-sm" @submit.prevent="addCheck">
          <Input v-model="check.name" :placeholder="t('workspaceView.checkName')" class="h-8 w-36" />
          <Input v-model="check.command" :placeholder="t('workspaceView.checkCommand')" class="h-8 min-w-48 flex-1 font-mono text-xs" />
          <Button size="sm" type="submit" :disabled="!check.name.trim() || !check.command.trim()"><Plus class="size-4" /> {{ t("workspaceView.add") }}</Button>
        </form>
      </section>

      <div v-if="ws.repoIds.length" class="rounded-lg border bg-card p-4 text-sm">
        {{ t("workspaceView.ready") }} <Button size="sm" class="ml-2" @click="store.view = { kind: 'session' }"><Plus class="size-4" /> {{ t("workspaceView.createSession") }}</Button>
        <span class="ml-2 text-xs text-muted-foreground">{{ t("workspaceView.sidebarHint") }}</span>
      </div>

      <section v-if="store.isAdmin" class="flex items-center gap-2 border-t pt-4">
        <template v-if="!confirmDelete">
          <Button size="sm" variant="ghost" class="text-destructive" :disabled="usage > 0" :title="usage ? t('workspaceView.notEmpty') : ''" @click="confirmDelete = true">
            <Trash2 class="size-4" /> {{ t("workspaceView.deleteWorkspace") }}
          </Button>
        </template>
        <template v-else>
          <span class="text-sm">{{ t("workspaceView.deleteConfirm", { name: ws.name }) }}</span>
          <Button size="sm" variant="destructive" @click="(store.deleteWorkspace(ws.id), (confirmDelete = false))">{{ t("workspaceView.delete") }}</Button>
          <Button size="sm" variant="ghost" @click="confirmDelete = false">{{ t("common.cancel") }}</Button>
        </template>
      </section>
  </PageShell>
  <div v-else class="grid h-full place-items-center text-sm text-muted-foreground">{{ t("workspaceView.none") }}</div>
</template>
