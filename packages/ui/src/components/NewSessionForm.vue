<script setup lang="ts">
import { Plus, Swords, X } from "@lucide/vue";
import { computed, ref, watch } from "vue";
import { recipeAsksInput } from "@maalem/protocol";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useMaalem } from "@/stores/maalem";

const props = defineProps<{ taskId?: string; compact?: boolean }>();
const emit = defineEmits<{ created: [] }>();
const store = useMaalem();
const chosen = ref<string[]>([]);
const taskId = ref(props.taskId ?? "");
const prompt = ref("");
// which agent runs the session: only asked when an extension offers more than one
const agent = ref("");
const usable = computed(() => store.agents.filter((a) => a.available));
const preferred = (list: { id: string }[]) => list.find((a) => a.id === store.setting<string>("sessions.defaultAgent"))?.id ?? list.find((a) => a.id === "claude-code")?.id ?? list[0]?.id ?? "";
// follow the default (user or workspace setting), unless the person picked another one that is still usable
watch(usable, (list) => { if (!list.some((a) => a.id === agent.value)) agent.value = preferred(list); }, { immediate: true });
watch(() => store.setting<string>("sessions.defaultAgent"), () => { agent.value = preferred(usable.value); });

const task = computed(() => store.taskOf(taskId.value || undefined));
// Picking a task preselects its repository scope.
watch(
  [() => store.wsRepos, taskId],
  () => {
    const known = new Set(store.wsRepos.map((r) => r.id));
    chosen.value = chosen.value.filter((id) => known.has(id));
    if (!chosen.value.length) chosen.value = (task.value?.repoIds?.length ? task.value.repoIds : store.wsRepos.map((r) => r.id)).filter((id) => known.has(id));
  },
  { immediate: true, deep: true },
);
watch([taskId, () => task.value?.repoIds.join()], () => {
  if (task.value?.repoIds.length) chosen.value = [...task.value.repoIds];
});

function toggle(id: string) {
  chosen.value = chosen.value.includes(id) ? chosen.value.filter((x) => x !== id) : [...chosen.value, id];
}
// a recipe of the workspace: its agent, model, mode, prompt and task apply; typing a prompt here overrides its prompt
const recipeId = ref("");
const recipe = computed(() => store.wsRecipes.find((r) => r.id === recipeId.value));
const input = ref("");
watch(() => store.wsRecipes.map((r) => r.id).join(), () => { if (recipeId.value && !recipe.value) recipeId.value = ""; });
watch(recipe, (r) => { if (r?.agent && usable.value.some((a) => a.id === r.agent)) agent.value = r.agent; input.value = ""; });
// a race: the same prompt on several sessions (agents or models), compared side by side afterwards
const race = ref(false);
const racers = ref<{ agent: string; model: string }[]>([]);
watch(race, (on) => { if (on && racers.value.length < 2) racers.value = [{ agent: agent.value, model: "" }, { agent: agent.value, model: "" }]; });
const needsInput = computed(() => !!recipe.value && recipeAsksInput(recipe.value));
const canSubmit = computed(() => chosen.value.length > 0 && (!needsInput.value || input.value.trim() !== "") && (!race.value || ((prompt.value.trim() !== "" || !!recipe.value?.prompt) && racers.value.length >= 2 && racers.value.every((r) => r.agent))));
function submit() {
  if (!canSubmit.value) return;
  if (race.value) {
    store.createSession({ repoIds: chosen.value, taskId: taskId.value || undefined, prompt: prompt.value.trim(), recipeId: recipeId.value, input: input.value, racers: racers.value.map((r) => ({ agent: r.agent, ...(r.model.trim() ? { model: r.model.trim() } : {}) })) });
    prompt.value = "";
    race.value = false;
    emit("created");
    return;
  }
  store.createSession({ repoIds: chosen.value, taskId: taskId.value || undefined, prompt: prompt.value.trim(), agent: recipe.value?.agent ? undefined : agent.value || undefined, recipeId: recipeId.value, input: input.value });
  input.value = "";
  prompt.value = "";
  emit("created");
}
</script>

<template>
  <form class="grid gap-2 border-t p-3" @submit.prevent="submit">
    <div v-if="!store.wsRepos.length" class="text-xs text-muted-foreground">
      Ce workspace n'a aucun dépôt.
      <button type="button" class="underline" @click="store.showWorkspace()">Ajouter un dépôt</button>
    </div>
    <fieldset v-else class="grid gap-1">
      <legend class="mb-1 text-[11px] uppercase tracking-wide text-muted-foreground">Dépôts de la session</legend>
      <label v-for="r in store.wsRepos" :key="r.id" class="flex cursor-pointer items-center gap-2 text-xs">
        <input type="checkbox" class="accent-primary" :checked="chosen.includes(r.id)" @change="toggle(r.id)" />
        <span class="font-mono">{{ r.name }}</span>
        <span v-if="task && task.repoIds.includes(r.id)" class="text-[10px] text-muted-foreground">(tâche)</span>
      </label>
    </fieldset>
    <select
      v-if="!compact && store.wsTasks.some((t) => t.status === 'open')"
      v-model="taskId"
      class="h-8 rounded-md border bg-background px-2 text-xs"
    >
      <option value="">Sans tâche</option>
      <option v-for="t in store.wsTasks.filter((t) => t.status === 'open')" :key="t.id" :value="t.id">{{ t.title }}</option>
    </select>
    <label v-if="store.agents.length > 1" class="flex items-center gap-2 text-xs">
      <span class="text-muted-foreground">Agent</span>
      <select v-model="agent" class="h-8 min-w-0 flex-1 rounded-md border bg-background px-2 text-xs">
        <option v-for="a in store.agents" :key="a.id" :value="a.id" :disabled="!a.available" :title="a.reason ?? a.description">{{ a.label }}{{ a.available ? "" : ` (indisponible : ${a.reason})` }}</option>
      </select>
    </label>
    <label v-if="store.wsRecipes.length" class="flex items-center gap-2 text-xs">
      <span class="text-muted-foreground">Recette</span>
      <select v-model="recipeId" class="h-8 min-w-0 flex-1 rounded-md border bg-background px-2 text-xs" :title="recipe?.description"><option value="">Aucune</option><option v-for="r in store.wsRecipes" :key="r.id" :value="r.id">{{ r.name }}</option></select>
    </label>
    <p v-if="recipe && (recipe.description || recipe.prompt)" class="rounded border bg-muted/30 px-2 py-1 text-[11px] text-muted-foreground">{{ recipe.description }}<template v-if="recipe.prompt"> « {{ recipe.prompt }} »</template></p>
    <input v-if="needsInput" v-model="input" class="h-8 rounded-md border bg-background px-2 text-xs" placeholder="Précisez (complète la recette)" />
    <Textarea v-model="prompt" rows="3" :placeholder="race ? 'Consigne (obligatoire : la même pour chaque concurrent)' : recipe?.prompt ? 'Remplace la consigne de la recette (optionnel)' : 'Consigne initiale (optionnelle)'" class="text-sm" />
    <label v-if="!compact" class="flex cursor-pointer items-center gap-2 text-xs"><input v-model="race" type="checkbox" class="accent-primary" /> <Swords class="size-3.5" /> Course : même consigne sur plusieurs sessions</label>
    <div v-if="race" class="grid gap-1">
      <div v-for="(r, i) in racers" :key="i" class="flex items-center gap-1">
        <select v-model="r.agent" class="h-8 min-w-0 flex-1 rounded-md border bg-background px-2 text-xs">
          <option v-for="a in usable" :key="a.id" :value="a.id">{{ a.label }}</option>
        </select>
        <input v-model="r.model" class="h-8 w-28 rounded-md border bg-background px-2 text-xs" placeholder="modèle (option)" title="Identifiant du modèle, tel que l'agent le propose ; vide = celui par défaut" />
        <button v-if="racers.length > 2" type="button" class="text-muted-foreground hover:text-foreground" title="Retirer ce concurrent" @click="racers.splice(i, 1)"><X class="size-3.5" /></button>
      </div>
      <button v-if="racers.length < 4" type="button" class="self-start text-xs text-muted-foreground underline" @click="racers.push({ agent: agent, model: '' })">Ajouter un concurrent</button>
    </div>
    <Button type="submit" size="sm" :disabled="!canSubmit"><component :is="race ? Swords : Plus" class="size-4" /> {{ race ? `Lancer la course (${racers.length})` : "Nouvelle session" }}{{ !race && chosen.length > 1 ? ` (${chosen.length} dépôts)` : "" }}</Button>
  </form>
</template>
