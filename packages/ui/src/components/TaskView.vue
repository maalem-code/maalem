<script setup lang="ts">
import PageShell from "./PageShell.vue";
import { CheckCircle2, History, RotateCcw, Trash2 } from "@lucide/vue";
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import CoordinationPanel from "./CoordinationPanel.vue";
import DeliveryPanel from "./DeliveryPanel.vue";
import NewSessionForm from "./NewSessionForm.vue";
import StateBadge from "./StateBadge.vue";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useMaalem } from "@/stores/maalem";

const { t } = useI18n();
const store = useMaalem();
const task = computed(() => (store.view.kind === "task" ? store.tasks.find((t) => t.id === (store.view as { id: string }).id) : undefined));
const sessions = computed(() => store.sessions.filter((s) => s.taskId === task.value?.id));
const free = computed(() => store.sessions.filter((s) => !s.taskId));
const title = ref("");
const description = ref("");
watch(task, (t) => {
  title.value = t?.title ?? "";
  description.value = t?.description ?? "";
}, { immediate: true });

function saveText() {
  if (!task.value) return;
  const patch: { title?: string; description?: string } = {};
  if (title.value.trim() && title.value.trim() !== task.value.title) patch.title = title.value.trim();
  if (description.value !== task.value.description) patch.description = description.value;
  if (Object.keys(patch).length) store.updateTask(task.value.id, patch);
}
function toggleRepo(id: string) {
  const t = task.value!;
  store.updateTask(t.id, { repoIds: t.repoIds.includes(id) ? t.repoIds.filter((x) => x !== id) : [...t.repoIds, id] });
}
const repoName = (id: string) => store.repos.find((r) => r.id === id)?.name ?? "?";
const confirmDelete = ref(false);
</script>

<template>
  <PageShell v-if="task">
    <template #title>
      <Input v-model="title" class="h-8 min-w-0 flex-1 border-transparent bg-transparent px-1 text-base font-semibold shadow-none hover:border-input focus-visible:border-input" @blur="saveText" @keydown.enter="($event.target as HTMLInputElement).blur()" />
    </template>
    <template #actions>
      <Badge :variant="task.status === 'done' ? 'secondary' : 'outline'">{{ task.status === "done" ? t("taskView.done") : t("taskView.open") }}</Badge>
    </template>
      <Textarea v-model="description" rows="3" :placeholder="t('taskView.descriptionPlaceholder')" class="text-sm" @blur="saveText" />

      <section class="flex flex-col gap-2">
        <h3 class="text-sm font-medium">{{ t("taskView.reposTitle") }}</h3>
        <p class="text-xs text-muted-foreground">{{ t("taskView.reposHelp") }}</p>
        <div class="flex flex-wrap gap-3">
          <label v-for="r in store.wsRepos" :key="r.id" class="flex cursor-pointer items-center gap-1.5 text-xs">
            <input type="checkbox" class="accent-primary" :checked="task.repoIds.includes(r.id)" @change="toggleRepo(r.id)" />
            <span class="font-mono">{{ r.name }}</span>
          </label>
          <span v-if="!store.wsRepos.length" class="text-xs text-muted-foreground">{{ t("taskView.noRepos") }}</span>
        </div>
      </section>

      <section class="flex flex-col gap-2">
        <h3 class="text-sm font-medium">{{ t("taskView.sessionsTitle", { count: sessions.length }) }}</h3>
        <p v-if="!sessions.length" class="text-sm text-muted-foreground">{{ t("taskView.noSessions") }}</p>
        <button
          v-for="s in sessions"
          :key="s.id"
          type="button"
          class="flex items-center gap-3 rounded-lg border bg-card p-3 text-left hover:bg-accent/40"
          @click="store.select(s.id)"
        >
          <StateBadge :state="s.state" />
          <span class="min-w-0 flex-1 truncate text-sm">{{ s.title }}</span>
          <Badge v-for="m in s.mounts" :key="m.name" variant="outline" class="font-mono text-[0.625rem]">{{ m.name }}</Badge>
          <span v-if="s.pendingApprovals" class="text-xs text-amber-400">{{ t("taskView.approvals", { count: s.pendingApprovals }, s.pendingApprovals) }}</span>
        </button>
        <div v-if="free.length" class="flex items-center gap-2 pt-1 text-xs text-muted-foreground">
          {{ t("taskView.attach") }}
          <select class="h-7 rounded-md border bg-background px-2 text-xs" @change="(e) => { const v = (e.target as HTMLSelectElement).value; if (v) store.setSessionTask(v, task!.id); (e.target as HTMLSelectElement).value = ''; }">
            <option value="">{{ t("taskView.choose") }}</option>
            <option v-for="s in free" :key="s.id" :value="s.id">{{ s.title }}</option>
          </select>
        </div>
      </section>

      <CoordinationPanel :key="task.id" :task-id="task.id" />

      <DeliveryPanel :key="`d-${task.id}`" :task-id="task.id" :task-title="task.title" />

      <section class="rounded-lg border">
        <h3 class="border-b px-3 py-2 text-sm font-medium">{{ t("taskView.newSessionTitle") }}</h3>
        <NewSessionForm :key="task.id" :task-id="task.id" compact class="border-t-0" />
      </section>

      <div class="flex items-center gap-2 border-t pt-4">
        <Button v-if="task.status === 'open'" size="sm" variant="outline" @click="store.updateTask(task.id, { status: 'done' })"><CheckCircle2 class="size-4" /> {{ t("taskView.markDone") }}</Button>
        <Button v-else size="sm" variant="outline" @click="store.updateTask(task.id, { status: 'open' })"><RotateCcw class="size-4" /> {{ t("taskView.reopen") }}</Button>
        <Button size="sm" variant="outline" @click="store.view = { kind: 'audit', scope: { task: task.id } }"><History class="size-4" /> {{ t("taskView.history") }}</Button>
        <template v-if="!confirmDelete">
          <Button size="sm" variant="ghost" class="ml-auto text-muted-foreground" @click="confirmDelete = true"><Trash2 class="size-4" /> {{ t("taskView.delete") }}</Button>
        </template>
        <template v-else>
          <span class="ml-auto text-xs text-muted-foreground">{{ t("taskView.deleteNote") }}</span>
          <Button size="sm" variant="destructive" @click="store.deleteTask(task.id)">{{ t("taskView.confirm") }}</Button>
          <Button size="sm" variant="ghost" @click="confirmDelete = false">{{ t("common.cancel") }}</Button>
        </template>
      </div>
  </PageShell>
</template>
