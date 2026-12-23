<script setup lang="ts">
import AgentSelect from "./AgentSelect.vue";
import { Plus, Swords, X } from "@lucide/vue";
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { DEFAULT_AGENT, recipeAsksInput } from "@maalem/protocol";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { drafts } from "@/lib/newsession";
import { useMaalem } from "@/stores/maalem";

const props = defineProps<{ taskId?: string; compact?: boolean }>();
const emit = defineEmits<{ created: [] }>();
const { t } = useI18n();
const store = useMaalem();
const chosen = ref<string[]>([]);
const taskId = ref(props.taskId ?? "");
const prompt = computed({ get: () => drafts[taskId.value] ?? "", set: (v) => (drafts[taskId.value] = v) }); // cleared once the session exists
// which agent runs the session: only asked when an extension offers more than one
const agent = ref("");
const usable = computed(() => store.agents.filter((a) => a.available));
const preferred = (list: { id: string }[]) => list.find((a) => a.id === store.setting<string>("sessions.defaultAgent"))?.id ?? list.find((a) => a.id === DEFAULT_AGENT)?.id ?? list[0]?.id ?? "";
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
const canSubmit = computed(() => !store.creating && store.connected && chosen.value.length > 0 && (!needsInput.value || input.value.trim() !== "") && (!race.value || ((prompt.value.trim() !== "" || !!recipe.value?.prompt) && racers.value.length >= 2 && racers.value.every((r) => r.agent))));
/** The draft goes once its session exists, unless it was changed meanwhile. */
async function create(o: Parameters<typeof store.createSession>[0]) {
  const key = taskId.value;
  const sent = drafts[key];
  if ((await store.createSession(o)) && drafts[key] === sent) delete drafts[key];
}
function submit() {
  if (!canSubmit.value) return;
  if (race.value) {
    void create({ repoIds: chosen.value, taskId: taskId.value || undefined, prompt: prompt.value.trim(), recipeId: recipeId.value, input: input.value, racers: racers.value.map((r) => ({ agent: r.agent, ...(r.model.trim() ? { model: r.model.trim() } : {}) })) });
    race.value = false;
    emit("created");
    return;
  }
  void create({ repoIds: chosen.value, taskId: taskId.value || undefined, prompt: prompt.value.trim(), agent: recipe.value?.agent ? undefined : agent.value || undefined, recipeId: recipeId.value, input: input.value });
  input.value = "";
  emit("created");
}
</script>

<template>
  <form class="grid gap-2 border-t p-3" @submit.prevent="submit">
    <div v-if="!store.wsRepos.length" class="text-xs text-muted-foreground">
      {{ t("newSession.noRepos") }}
      <button type="button" class="underline" @click="store.showWorkspace()">{{ t("newSession.addRepo") }}</button>
    </div>
    <fieldset v-else class="grid gap-1">
      <legend class="mb-1 text-[0.6875rem] uppercase tracking-wide text-muted-foreground">{{ t("newSession.sessionRepos") }}</legend>
      <label v-for="r in store.wsRepos" :key="r.id" class="flex cursor-pointer items-center gap-2 text-xs">
        <input type="checkbox" class="accent-primary" :checked="chosen.includes(r.id)" @change="toggle(r.id)" />
        <span class="font-mono">{{ r.name }}</span>
        <span v-if="task && task.repoIds.includes(r.id)" class="text-[0.625rem] text-muted-foreground">{{ t("newSession.fromTask") }}</span>
      </label>
    </fieldset>
    <select
      v-if="!compact && store.wsTasks.some((x) => x.status === 'open')"
      v-model="taskId"
      class="h-8 rounded-md border bg-background px-2 text-xs"
    >
      <option value="">{{ t("newSession.noTask") }}</option>
      <option v-for="x in store.wsTasks.filter((y) => y.status === 'open')" :key="x.id" :value="x.id">{{ x.title }}</option>
    </select>
    <label v-if="store.agents.length > 1" class="flex items-center gap-2 text-xs">
      <span class="text-muted-foreground">{{ t("newSession.agent") }}</span>
      <AgentSelect v-model="agent" :agents="store.agents" class="flex-1" />
    </label>
    <label v-if="store.wsRecipes.length" class="flex items-center gap-2 text-xs">
      <span class="text-muted-foreground">{{ t("newSession.recipe") }}</span>
      <select v-model="recipeId" class="h-8 min-w-0 flex-1 rounded-md border bg-background px-2 text-xs" :title="recipe?.description"><option value="">{{ t("newSession.recipeNone") }}</option><option v-for="r in store.wsRecipes" :key="r.id" :value="r.id">{{ r.name }}</option></select>
    </label>
    <p v-if="recipe && (recipe.description || recipe.prompt)" class="rounded border bg-muted/30 px-2 py-1 text-[0.6875rem] text-muted-foreground">{{ recipe.description }}<template v-if="recipe.prompt"> « {{ recipe.prompt }} »</template></p>
    <input v-if="needsInput" v-model="input" class="h-8 rounded-md border bg-background px-2 text-xs" :placeholder="t('newSession.askInput')" />
    <Textarea v-model="prompt" rows="3" :placeholder="race ? t('newSession.promptRace') : recipe?.prompt ? t('newSession.promptRecipe') : t('newSession.promptInitial')" class="text-sm" />
    <label v-if="!compact" class="flex cursor-pointer items-center gap-2 text-xs"><input v-model="race" type="checkbox" class="accent-primary" /> <Swords class="size-3.5" /> {{ t("newSession.race") }}</label>
    <div v-if="race" class="grid gap-1">
      <div v-for="(r, i) in racers" :key="i" class="flex items-center gap-1">
        <AgentSelect v-model="r.agent" :agents="usable" class="flex-1" />
        <input v-model="r.model" class="h-8 w-28 rounded-md border bg-background px-2 text-xs" :placeholder="t('newSession.modelPlaceholder')" :title="t('newSession.modelTitle')" />
        <button v-if="racers.length > 2" type="button" class="text-muted-foreground hover:text-foreground" :title="t('newSession.removeRacer')" @click="racers.splice(i, 1)"><X class="size-3.5" /></button>
      </div>
      <button v-if="racers.length < 4" type="button" class="self-start text-xs text-muted-foreground underline" @click="racers.push({ agent: agent, model: '' })">{{ t("newSession.addRacer") }}</button>
    </div>
    <Button type="submit" size="sm" :disabled="!canSubmit"><component :is="race ? Swords : Plus" class="size-4" /> {{ race ? t("newSession.startRace", { count: racers.length }) : t("newSession.newSession") }}{{ !race && chosen.length > 1 ? t("newSession.repoCount", { count: chosen.length }) : "" }}</Button>
  </form>
</template>
