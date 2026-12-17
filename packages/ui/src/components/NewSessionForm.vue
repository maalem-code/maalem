<script setup lang="ts">
import { Plus } from "@lucide/vue";
import { computed, ref, watch } from "vue";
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
function submit() {
  if (!chosen.value.length) return;
  store.createSession({ repoIds: chosen.value, taskId: taskId.value || undefined, prompt: prompt.value.trim(), agent: agent.value || undefined });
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
    <Textarea v-model="prompt" rows="3" placeholder="Consigne initiale (optionnelle)" class="text-sm" />
    <Button type="submit" size="sm" :disabled="!chosen.length"><Plus class="size-4" /> Nouvelle session{{ chosen.length > 1 ? ` (${chosen.length} dépôts)` : "" }}</Button>
  </form>
</template>
