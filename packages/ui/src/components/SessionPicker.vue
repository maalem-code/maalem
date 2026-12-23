<script setup lang="ts">
import { ArrowLeft, BellRing, Copy, Ellipsis, ExternalLink, FolderGit2, GitBranch, ListChecks, LoaderCircle, Pencil, Play, Plus, Square, SquareTerminal, Trash2 } from "@lucide/vue";
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { DEFAULT_AGENT, type ExternalSession } from "@maalem/protocol";
import NewSessionForm from "./NewSessionForm.vue";
import AgentIcon from "./AgentIcon.vue";
import StateBadge from "./StateBadge.vue";
import { ATTENTION_LABEL } from "@/lib/attention";
import { copyText, openMenu } from "@/lib/contextmenu";
import { newSessionOpen as newSession } from "@/lib/newsession";
import { repoFor } from "@/lib/history";
import { sidebarOpen } from "@/lib/layout";
import { isMobile } from "@/lib/mobile";
import { ago } from "@/lib/sessionmeta";
import { cn } from "@/lib/utils";
import { useMaalem } from "@/stores/maalem";
import { useI18n } from "vue-i18n";

/** What needs the human first, then every session of the workspace, and the form to start one. */
const emit = defineEmits<{ picked: [id: string] }>();
/** `bare`: the side panel already gives the title and the button for a new session. */
defineProps<{ bare?: boolean }>();
const store = useMaalem();
const { t } = useI18n();
// the session asked for here has just been opened
watch(() => store.createdId, (id) => id && emit("picked", id));
// reviewer sessions (reviewOf) are reached from the diff; they stay out of the list unless asked
const showReviewers = ref(false);
const reviewerCount = computed(() => store.wsSessions.filter((s) => s.reviewOf).length);
const listed = computed(() => (showReviewers.value ? store.wsSessions : store.wsSessions.filter((s) => !s.reviewOf)));
// what an agent does outside Maalem in the folders of this workspace: opened to be followed, not moved
const outside = computed(() => store.recentExternal.filter((s) => !s.inMaalem && repoFor(s.cwd, store.wsRepos)).slice(0, 8));
// the list stays on screen: read again from time to time, when it comes back in view, and when a session was made (it may be one of them)
const refresh = () => !document.hidden && (isMobile.value || sidebarOpen.value) && store.connected && store.loadRecent();
let timer: ReturnType<typeof setInterval>;
onMounted(() => { store.loadRecent(); timer = setInterval(refresh, 20_000); });
onBeforeUnmount(() => clearInterval(timer));
watch([sidebarOpen, () => store.connected, () => store.wsSessions.length], refresh);
// one opens the form to write: the cursor is in it, and Escape leaves it
const form = ref<HTMLElement>();
watch(form, (el) => el?.querySelector("textarea")?.focus());
function follow(id: string) {
  store.showExternal(DEFAULT_AGENT, id);
  emit("picked", id);
}
/** A copy of it here, in the folder it works in. */
function bring(s: ExternalSession) {
  const repo = repoFor(s.cwd, store.wsRepos);
  if (repo && confirm(t(Date.now() - s.updatedAt < 120_000 ? "folders.confirmImportLive" : "folders.confirmImport", { title: s.title, folder: store.wsRepos.find((r) => r.id === repo)!.name }))) void store.createSession({ repoIds: [repo], agent: DEFAULT_AGENT, adopt: s.id });
}
function showFolders() {
  store.showExternal(DEFAULT_AGENT);
  emit("picked", "");
}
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
    !!s.continueCommand && { label: t("sessionPicker.continueOutside"), icon: SquareTerminal, action: () => copyText(s.continueCommand!, t("sessionPicker.commandCopied")) },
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
    <section v-if="store.attention.length && !newSession" class="order-last max-h-[40%] shrink-0 overflow-y-auto border-t bg-amber-500/5 max-md:order-first max-md:border-b max-md:border-t-0" :aria-label="t('sessionPicker.attention')">
      <div class="flex items-center gap-1.5 px-3 pb-0.5 pt-1.5 text-[0.6875rem] uppercase tracking-wide text-amber-300">
        <BellRing class="size-3.5" /> {{ t("sessionPicker.attention") }} <span class="tabular-nums">{{ store.attention.length }}</span>
      </div>
      <button v-for="i in store.attention" :key="i.sessionId" type="button" class="flex min-h-8 w-full items-center gap-2 px-3 py-1 text-left text-[0.75rem] hover:bg-accent/50" @click="pick(i.sessionId)">
        <span :class="cn('size-1.5 shrink-0 rounded-full', i.kind === 'approval' && 'bg-amber-400', i.kind === 'error' && 'bg-red-400', i.kind === 'handoff' && 'bg-sky-400', i.kind === 'done' && 'bg-emerald-400')" />
        <span class="min-w-0 flex-1 truncate">{{ i.title }}</span>
        <span class="shrink-0 text-[0.6875rem] text-muted-foreground">{{ i.count > 1 ? `${i.count} · ` : "" }}{{ ATTENTION_LABEL[i.kind] }}</span>
      </button>
    </section>
    <div v-if="!bare || reviewerCount" class="flex items-center gap-1 px-3 pb-1 pt-1.5 text-[0.6875rem] uppercase tracking-wide text-muted-foreground">
      <template v-if="!bare">{{ t("sessionPicker.sessions") }} <span class="tabular-nums">{{ listed.length }}</span></template>
      <button v-if="reviewerCount" type="button" :class="cn('ml-1 rounded px-1 text-[0.625rem] normal-case hover:bg-accent', showReviewers && 'bg-accent')" :title="showReviewers ? t('sessionPicker.hideReviewers') : t('sessionPicker.showReviewers')" @click="showReviewers = !showReviewers">{{ t("sessionPicker.reviewers", { count: reviewerCount }, reviewerCount) }}</button>
      <button v-if="!bare" type="button" :class="cn('ml-auto flex items-center gap-1 rounded px-1.5 py-0.5 text-xs normal-case tracking-normal text-foreground hover:bg-accent', newSession && 'bg-accent')" :aria-expanded="newSession" @click="newSession = !newSession"><Plus class="size-3.5" /> {{ t("sessionPicker.newSession") }}</button>
    </div>
    <!-- the form takes the place of the list: two things to read at once were one too many -->
    <div v-if="newSession" ref="form" class="min-h-0 flex-1 overflow-y-auto">
      <button type="button" class="flex items-center gap-1.5 py-1.5 pl-[26px] pr-3 text-xs text-muted-foreground hover:text-foreground" @click="newSession = false"><ArrowLeft class="size-3.5" /> {{ t("sessionPicker.backToList") }}</button>
      <NewSessionForm class="border-t-0 pl-[26px] pt-1.5" @keydown.esc="!$event.defaultPrevented && (newSession = false)" @created="newSession = false" />
    </div>
    <div v-else class="min-h-0 flex-1 overflow-y-auto">
      <p v-if="store.creating" role="status" class="flex items-center gap-2 px-3 py-2 text-[0.8125rem] text-muted-foreground"><LoaderCircle class="size-4 animate-spin motion-reduce:animate-none" /> {{ t("sessionPicker.starting") }}</p>
      <p v-if="!listed.length && !newSession && !store.creating" class="pb-2 pl-[26px] pr-3 text-xs text-muted-foreground">{{ t("sessionPicker.none") }} <button type="button" class="underline" @click="newSession = true">{{ t("sessionPicker.createOne") }}</button></p>
      <div v-for="s in listed" :key="s.id" :class="cn('group relative transition-colors hover:bg-accent/50', s.id === store.selectedId && store.view.kind === 'session' && 'bg-accent font-medium')" @contextmenu="sessionMenu($event, s)">
        <button type="button" class="flex w-full items-start gap-1.5 py-1.5 pl-[26px] pr-10 text-left" :aria-current="s.id === store.selectedId" @click="pick(s.id)">
          <StateBadge :state="s.state" class="mt-[3px] [&_svg]:size-3.5" />
          <span class="min-w-0 flex-1">
            <span class="block truncate text-[0.8125rem]">{{ s.title }}</span>
            <span class="flex items-center gap-1 text-[0.6875rem] text-muted-foreground">
              <span class="shrink-0">{{ ago(s.createdAt) || t("sessionPicker.justNow") }}</span><span aria-hidden="true">·</span>
              <span class="truncate" :title="t('sessionPicker.onRepos', { repos: s.mounts.map((m) => m.name).join(', ') })">{{ s.mounts.map((m) => m.name).join(", ") }}</span>
              <template v-if="s.taskId && store.taskOf(s.taskId)"><ListChecks class="ml-1 size-3 shrink-0" /><span class="truncate">{{ store.taskOf(s.taskId)!.title }}</span></template>
            </span>
            <span v-if="s.inboxPending" class="block text-[0.6875rem] text-sky-300">{{ t("sessionPicker.inbox", { count: s.inboxPending }) }}</span>
          </span>
        </button>
        <button type="button" class="absolute right-2 top-2 grid size-6 place-items-center rounded text-muted-foreground hover:bg-accent hover:text-foreground" :title="t('sessionPicker.actions')" :aria-label="t('sessionPicker.actionsFor', { title: s.title })" @click="sessionMenu($event, s)"><Ellipsis class="size-4" /></button>
      </div>
      <template v-if="store.isAdmin && store.wsRepos.length">
        <button v-if="isMobile" type="button" class="flex w-full items-center gap-2 border-t px-3 py-2 text-left text-[0.8125rem] hover:bg-accent/50" @click="showFolders"><FolderGit2 class="size-4 shrink-0 text-muted-foreground" /> {{ t("folders.menu", { count: store.wsRepos.length }, store.wsRepos.length) }}</button>
        <div v-if="outside.length" class="pb-1 pl-[26px] pt-3 text-xs text-muted-foreground">{{ t("folders.outsideTitle") }}</div>
        <div v-for="s in outside" :key="s.id" :class="cn('group relative hover:bg-accent/50', store.view.kind === 'external' && store.view.id === s.id && 'bg-accent')">
          <button type="button" class="flex w-full items-start gap-1.5 py-1.5 pl-[26px] pr-3 text-left" :title="t('folders.follow')" @click="follow(s.id)">
            <AgentIcon :agent="DEFAULT_AGENT" class="mt-[3px] size-3.5 shrink-0" />
            <span class="min-w-0 flex-1"><span class="block truncate pr-16 text-[0.8125rem]">{{ s.title }}</span><span class="block truncate text-[0.6875rem] text-muted-foreground" :title="s.at ?? s.cwd">{{ ago(s.updatedAt) || t("sessionPicker.justNow") }} · {{ store.wsRepos.find((r) => r.id === repoFor(s.cwd, store.wsRepos))?.name ?? s.cwd.split("/").pop() }}{{ s.worktree ? ` · ${t("explorer.worktree", 1)}` : "" }}{{ s.branch ? ` · ${s.branch}` : "" }}</span></span>
          </button>
          <button v-if="s.maalemSession" type="button" class="absolute right-2 top-1.5 rounded px-1.5 py-0.5 text-[0.6875rem] text-muted-foreground hover:bg-accent hover:text-foreground" :title="t('folders.importedTitle')" @click="pick(s.maalemSession)">{{ t("folders.imported") }}</button>
          <button v-else type="button" class="absolute right-2 top-1.5 rounded border bg-background px-1.5 py-0.5 text-[0.6875rem] text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40" :disabled="!!store.creating" :title="t('folders.importTitle')" :aria-label="t('folders.importNamed', { title: s.title })" @click="bring(s)">{{ t("claudeSessions.importButton") }}</button>
        </div>
      </template>
    </div>
  </div>
</template>
