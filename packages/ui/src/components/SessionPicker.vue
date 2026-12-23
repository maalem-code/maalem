<script setup lang="ts">
import { BellRing, Copy, Ellipsis, ExternalLink, GitBranch, ListChecks, LoaderCircle, Pencil, Play, Plus, Square, Trash2 } from "@lucide/vue";
import { computed, ref, watch } from "vue";
import NewSessionForm from "./NewSessionForm.vue";
import StateBadge from "./StateBadge.vue";
import { ATTENTION_LABEL } from "@/lib/attention";
import { copyText, openMenu } from "@/lib/contextmenu";
import { newSessionOpen as newSession } from "@/lib/newsession";
import { ago } from "@/lib/sessionmeta";
import { cn } from "@/lib/utils";
import { useMaalem } from "@/stores/maalem";
import { useI18n } from "vue-i18n";

/** What needs the human first, then every session of the workspace, and the form to start one. */
const emit = defineEmits<{ picked: [id: string] }>();
const store = useMaalem();
const { t } = useI18n();
// the session asked for here has just been opened
watch(() => store.createdId, (id) => id && emit("picked", id));
// reviewer sessions (reviewOf) are reached from the diff; they stay out of the list unless asked
const showReviewers = ref(false);
const reviewerCount = computed(() => store.wsSessions.filter((s) => s.reviewOf).length);
const listed = computed(() => (showReviewers.value ? store.wsSessions : store.wsSessions.filter((s) => !s.reviewOf)));
function pick(id: string) {
  store.select(id);
  emit("picked", id);
}
function openItem(id: string) {
  store.openAttention(id);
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
    { separator: true },
    (store.isAdmin || s.createdBy === store.me?.id) && { label: t("sessionPicker.remove"), icon: Trash2, danger: true, action: () => { if (confirm(t("sessionPicker.confirmRemove", { title: s.title }))) store.removeSession(s.id); } },
  ]);
}
</script>

<template>
  <div class="flex min-h-0 flex-col">
    <!-- under the list (above it on a phone): coming and going, it must not move what the mouse is about to click -->
    <section v-if="store.attention.length" class="order-last max-h-[40%] shrink-0 overflow-y-auto border-t bg-amber-500/5 max-md:order-first max-md:border-b max-md:border-t-0" :aria-label="t('sessionPicker.attention')">
      <div class="flex items-center gap-1.5 px-3 pb-0.5 pt-1.5 text-[0.6875rem] uppercase tracking-wide text-amber-300">
        <BellRing class="size-3.5" /> {{ t("sessionPicker.attention") }} <span class="tabular-nums">{{ store.attention.length }}</span>
      </div>
      <button v-for="i in store.attention" :key="i.sessionId" type="button" class="flex min-h-8 w-full items-center gap-2 px-3 py-1 text-left text-[0.75rem] hover:bg-accent/50" @click="openItem(i.sessionId)">
        <span :class="cn('size-1.5 shrink-0 rounded-full', i.kind === 'approval' && 'bg-amber-400', i.kind === 'error' && 'bg-red-400', i.kind === 'handoff' && 'bg-sky-400', i.kind === 'done' && 'bg-emerald-400')" />
        <span class="min-w-0 flex-1">
          <span class="block truncate">{{ i.title }}</span>
          <span v-if="i.ask?.title" class="block truncate font-mono text-[0.6875rem] text-muted-foreground" :title="i.ask.title">{{ i.ask.title }}</span>
        </span>
        <span class="shrink-0 text-[0.6875rem] text-muted-foreground">{{ i.count > 1 ? `${i.count} · ` : "" }}{{ ATTENTION_LABEL[i.kind] }}</span>
      </button>
    </section>
    <div class="flex items-center gap-1 px-3 pb-1 pt-1.5 text-[0.6875rem] uppercase tracking-wide text-muted-foreground">
      {{ t("sessionPicker.sessions") }} <span class="tabular-nums">{{ listed.length }}</span>
      <button v-if="reviewerCount" type="button" :class="cn('ml-1 rounded px-1 text-[0.625rem] normal-case hover:bg-accent', showReviewers && 'bg-accent')" :title="showReviewers ? t('sessionPicker.hideReviewers') : t('sessionPicker.showReviewers')" @click="showReviewers = !showReviewers">{{ t("sessionPicker.reviewers", { count: reviewerCount }, reviewerCount) }}</button>
      <button type="button" :class="cn('ml-auto flex items-center gap-1 rounded px-1.5 py-0.5 text-xs normal-case tracking-normal text-foreground hover:bg-accent', newSession && 'bg-accent')" :aria-expanded="newSession" @click="newSession = !newSession"><Plus class="size-3.5" /> {{ t("sessionPicker.newSession") }}</button>
    </div>
    <NewSessionForm v-if="newSession" class="max-h-[60%] shrink-0 overflow-y-auto border-y" @created="newSession = false" />
    <div class="min-h-0 flex-1 overflow-y-auto">
      <p v-if="store.creating" role="status" class="flex items-center gap-2 px-3 py-2 text-[0.8125rem] text-muted-foreground"><LoaderCircle class="size-4 animate-spin motion-reduce:animate-none" /> {{ t("sessionPicker.starting") }}</p>
      <p v-if="!listed.length && !newSession && !store.creating" class="px-3 py-2 text-xs text-muted-foreground">{{ t("sessionPicker.none") }} <button type="button" class="underline" @click="newSession = true">{{ t("sessionPicker.createOne") }}</button></p>
      <div v-for="s in listed" :key="s.id" :class="cn('group relative transition-colors hover:bg-accent/50', s.id === store.selectedId && store.view.kind === 'session' && 'bg-accent')" @contextmenu="sessionMenu($event, s)">
        <button type="button" class="flex w-full items-start gap-2 py-1.5 pl-3 pr-10 text-left" :aria-current="s.id === store.selectedId" @click="pick(s.id)">
          <StateBadge :state="s.state" class="mt-0.5" />
          <span class="min-w-0 flex-1">
            <span class="block truncate text-[0.8125rem]">{{ s.title }}</span>
            <span class="flex items-center gap-1 text-[0.6875rem] text-muted-foreground">
              <span class="shrink-0">{{ ago(s.createdAt) || t("sessionPicker.justNow") }}</span><span aria-hidden="true">·</span>
              <span class="truncate font-mono">{{ s.mounts.map((m) => m.name).join(" + ") }}</span>
              <template v-if="s.taskId && store.taskOf(s.taskId)"><ListChecks class="ml-1 size-3 shrink-0" /><span class="truncate">{{ store.taskOf(s.taskId)!.title }}</span></template>
            </span>
            <span v-if="s.inboxPending" class="block text-[0.6875rem] text-sky-300">{{ t("sessionPicker.inbox", { count: s.inboxPending }) }}</span>
          </span>
        </button>
        <button type="button" class="absolute right-2 top-2 grid size-6 place-items-center rounded text-muted-foreground hover:bg-accent hover:text-foreground" :title="t('sessionPicker.actions')" :aria-label="t('sessionPicker.actionsFor', { title: s.title })" @click="sessionMenu($event, s)"><Ellipsis class="size-4" /></button>
      </div>
    </div>
  </div>
</template>
