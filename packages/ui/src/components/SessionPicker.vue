<script setup lang="ts">
import { BellRing, Check, Copy, ExternalLink, GitBranch, ListChecks, Pencil, Play, Plus, Square } from "@lucide/vue";
import { computed, ref } from "vue";
import NewSessionForm from "./NewSessionForm.vue";
import StateBadge from "./StateBadge.vue";
import { ATTENTION_LABEL } from "@/lib/attention";
import { copyText, openMenu } from "@/lib/contextmenu";
import { cn } from "@/lib/utils";
import { useMaalem } from "@/stores/maalem";
import { useI18n } from "vue-i18n";

/** What needs the human first, then every session of the workspace, and the form to start one. */
const emit = defineEmits<{ picked: [id: string] }>();
const store = useMaalem();
const { t } = useI18n();
const newSession = ref(false);
// reviewer sessions (reviewOf) are reached from the diff; they stay out of the list unless asked
const showReviewers = ref(false);
const reviewerCount = computed(() => store.wsSessions.filter((s) => s.reviewOf).length);
const listed = computed(() => (showReviewers.value ? store.wsSessions : store.wsSessions.filter((s) => !s.reviewOf)));
function pick(id: string) {
  store.select(id);
  emit("picked", id);
}
function sessionMenu(e: MouseEvent, s: (typeof store.wsSessions)[number]) {
  openMenu(e, [
    { label: t("sessionPicker.open"), icon: ExternalLink, action: () => pick(s.id) },
    s.resumable && { label: t("sessionPicker.resume"), icon: Play, action: () => (store.select(s.id), store.resume()) },
    (s.state === "working" || s.state === "waiting-approval") && { label: t("sessionPicker.interrupt"), icon: Square, action: () => (store.select(s.id), store.cancel()) },
    { separator: true },
    s.mounts[0] && { label: t("sessionPicker.copyBranch"), icon: GitBranch, action: () => copyText(s.mounts[0]!.branch, t("sessionPicker.branchCopied")) },
    { label: t("sessionPicker.copyWorktree"), icon: Copy, action: () => copyText(s.cwd, t("sessionPicker.pathCopied")) },
    { label: t("sessionPicker.rename"), icon: Pencil, action: () => (store.select(s.id), (store.renaming = s.id), emit("picked", s.id)) },
    { label: t("sessionPicker.copyTitle"), icon: Copy, action: () => copyText(s.title, t("sessionPicker.titleCopied")) },
  ]);
}
</script>

<template>
  <div class="flex min-h-0 flex-col">
    <section v-if="store.attention.length" class="shrink-0 border-b bg-amber-500/5" :aria-label="t('sessionPicker.attention')">
      <div class="flex items-center gap-1.5 px-3 pb-0.5 pt-1.5 text-[0.6875rem] uppercase tracking-wide text-amber-300">
        <BellRing class="size-3.5" /> {{ t("sessionPicker.attention") }} <span class="tabular-nums">{{ store.attention.length }}</span>
      </div>
      <button v-for="i in store.attention" :key="i.sessionId" type="button" class="flex min-h-8 w-full items-center gap-2 px-3 py-1 text-left text-[0.75rem] hover:bg-accent/50" @click="pick(i.sessionId)">
        <span :class="cn('size-1.5 shrink-0 rounded-full', i.kind === 'approval' && 'bg-amber-400', i.kind === 'error' && 'bg-red-400', i.kind === 'handoff' && 'bg-sky-400', i.kind === 'done' && 'bg-emerald-400')" />
        <span class="min-w-0 flex-1 truncate">{{ i.title }}</span>
        <span class="shrink-0 text-[0.6875rem] text-muted-foreground">{{ i.count > 1 ? `${i.count} · ` : "" }}{{ ATTENTION_LABEL[i.kind] }}</span>
      </button>
    </section>
    <div class="flex items-center gap-1 px-3 pb-1 pt-1.5 text-[0.6875rem] uppercase tracking-wide text-muted-foreground">
      {{ t("sessionPicker.sessions") }} <span class="tabular-nums">{{ listed.length }}</span>
      <button v-if="reviewerCount" type="button" :class="cn('ml-1 rounded px-1 text-[0.625rem] normal-case hover:bg-accent', showReviewers && 'bg-accent')" :title="showReviewers ? t('sessionPicker.hideReviewers') : t('sessionPicker.showReviewers')" @click="showReviewers = !showReviewers">{{ t("sessionPicker.reviewers", { count: reviewerCount }, reviewerCount) }}</button>
      <button type="button" :class="cn('ml-auto rounded p-0.5 hover:bg-accent', newSession && 'bg-accent')" :title="t('sessionPicker.newSession')" :aria-label="t('sessionPicker.newSession')" @click="newSession = !newSession"><Plus class="size-3.5" /></button>
    </div>
    <NewSessionForm v-if="newSession" class="max-h-[60%] shrink-0 overflow-y-auto border-y" @created="newSession = false" />
    <div class="min-h-0 flex-1 overflow-y-auto">
      <p v-if="!listed.length && !newSession" class="px-3 py-2 text-xs text-muted-foreground">{{ t("sessionPicker.none") }} <button type="button" class="underline" @click="newSession = true">{{ t("sessionPicker.createOne") }}</button></p>
      <button
        v-for="s in listed"
        :key="s.id"
        type="button"
        :class="cn('flex w-full items-start gap-2 px-3 py-1.5 text-left transition-colors hover:bg-accent/50', s.id === store.selectedId && store.view.kind === 'session' && 'bg-accent')"
        @click="pick(s.id)"
        @contextmenu="sessionMenu($event, s)"
      >
        <StateBadge :state="s.state" class="mt-0.5" />
        <span class="min-w-0 flex-1">
          <span class="block truncate text-[0.8125rem]">{{ s.title }}</span>
          <span class="flex items-center gap-1 text-[0.6875rem] text-muted-foreground">
            <span class="truncate font-mono">{{ s.mounts.map((m) => m.name).join(" + ") }}</span>
            <template v-if="s.taskId && store.taskOf(s.taskId)"><ListChecks class="ml-1 size-3 shrink-0" /><span class="truncate">{{ store.taskOf(s.taskId)!.title }}</span></template>
          </span>
          <span v-if="s.inboxPending" class="block text-[0.6875rem] text-sky-300">{{ t("sessionPicker.inbox", { count: s.inboxPending }) }}</span>
        </span>
        <Check v-if="s.id === store.selectedId && store.view.kind === 'session'" class="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
      </button>
    </div>
  </div>
</template>
