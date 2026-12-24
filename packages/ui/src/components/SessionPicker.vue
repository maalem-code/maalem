<script setup lang="ts">
import { ArrowLeft, ChevronRight, Copy, Ellipsis, ExternalLink, FolderGit2, GitBranch, ListChecks, LoaderCircle, Pencil, Play, Plus, Square, SquareTerminal, Trash2 } from "@lucide/vue";
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import NewSessionForm from "./NewSessionForm.vue";
import AttentionList from "./AttentionList.vue";
import AgentIcon from "./AgentIcon.vue";
import StateBadge from "./StateBadge.vue";
import { copyText, openMenu } from "@/lib/contextmenu";
import { newSessionOpen as newSession } from "@/lib/newsession";
import { repoFor } from "@/lib/history";
import { keptOpen, sidebarOpen } from "@/lib/layout";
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
const outside = computed(() => store.recentExternal.filter((s) => !s.inMaalem && !s.kept && (s.repoId ? store.wsRepos.some((r) => r.id === s.repoId) : repoFor(s.cwd, store.wsRepos))).slice(0, 8));
// what was brought into Maalem and not gone on with yet: a folded group, it may be long
const MANY = 50;
const allKept = ref(false);
const keptShown = computed(() => (allKept.value ? store.wsKept : store.wsKept.slice(0, MANY)));
const agentName = (id: string) => store.agents.find((a) => a.id === id)?.label ?? id;
type Outside = { id: string; agent: string; title: string; cwd: string; at?: string };
const isShown = (s: Outside) => store.view.kind === "external" && store.view.id === s.id && store.view.agent === s.agent;
const where = (s: Outside & { repoId?: string }) => store.repos.find((r) => r.id === (s.repoId ?? repoFor(s.cwd, store.wsRepos)))?.name ?? s.cwd.split("/").pop();
function keptMenu(e: MouseEvent, s: Outside) {
  openMenu(e, [
    { label: t("sessionPicker.open"), icon: ExternalLink, action: () => follow(s) },
    { label: t("recover.resume"), icon: Play, action: () => follow(s, true) },
    { separator: true },
    { label: t("sessionPicker.copyTitle"), icon: Copy, action: () => copyText(s.title) },
    { label: t("recover.forget"), icon: Trash2, danger: true, action: () => confirm(t("recover.confirmForget", { title: s.title })) && store.forgetKept(s.agent, [s.id]) },
  ]);
}
// the list stays on screen: read again from time to time, when it comes back in view, and when a session was made (it may be one of them)
const refresh = () => !document.hidden && (isMobile.value || sidebarOpen.value) && store.connected && store.loadRecent();
let timer: ReturnType<typeof setInterval>;
onMounted(() => { store.loadRecent(); timer = setInterval(refresh, 20_000); });
onBeforeUnmount(() => clearInterval(timer));
watch([sidebarOpen, () => store.connected, () => store.wsSessions.length, () => store.withHistory.length], refresh);
// one opens the form to write: the cursor is in it, and Escape leaves it
const form = ref<HTMLElement>();
watch(form, (el) => el?.querySelector("textarea")?.focus());
function follow(s: Outside, resume = false) {
  store.showExternal(s.agent, s.id, resume);
  emit("picked", s.id);
}
function recoverPage() {
  store.view = { kind: "history" };
  emit("picked", "");
}
function showFolders() {
  store.showExternal(store.historyAgent);
  emit("picked", "");
}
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
    !!s.continueCommand && { label: t("sessionPicker.continueOutside", { agent: agentName(s.agent) }), icon: SquareTerminal, action: () => copyText(s.continueCommand!, t("sessionPicker.commandCopied")) },
    { label: t("sessionPicker.rename"), icon: Pencil, action: () => (store.select(s.id), (store.renaming = s.id), emit("picked", s.id)) },
    { label: t("sessionPicker.copyTitle"), icon: Copy, action: () => copyText(s.title, t("sessionPicker.titleCopied")) },
    { separator: true },
    (store.isAdmin || s.createdBy === store.me?.id) && { label: t("sessionPicker.remove"), icon: Trash2, danger: true, action: () => { if (confirm(t("sessionPicker.confirmRemove", { title: s.title }))) store.removeSession(s.id); } },
  ]);
}
</script>

<template>
  <div class="flex min-h-0 flex-col">
    <!-- on a desktop it is at the foot of the side panel, whatever the panel shows -->
    <AttentionList v-if="isMobile && !newSession" class="max-h-[40%] shrink-0 border-b" @picked="openItem" />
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
      <div v-for="s in listed" :key="s.id" :class="cn('group relative transition-colors hover:bg-accent/50', s.id === store.selectedId && store.view.kind === 'session' && 'bg-accent hover:bg-accent font-medium')" @contextmenu="sessionMenu($event, s)">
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
      <template v-if="store.isAdmin && store.workspace">
        <button v-if="isMobile && store.wsRepos.length" type="button" class="flex w-full items-center gap-2 border-t px-3 py-2 text-left text-[0.8125rem] hover:bg-accent/50" @click="showFolders"><FolderGit2 class="size-4 shrink-0 text-muted-foreground" /> {{ t("folders.menu", { count: store.wsRepos.length }, store.wsRepos.length) }}</button>
        <button v-if="store.wsKept.length" type="button" class="flex w-full items-center gap-1.5 pb-1 pl-3 pt-3 text-left text-xs text-muted-foreground hover:text-foreground" :aria-expanded="keptOpen" @click="keptOpen = !keptOpen"><ChevronRight :class="cn('size-3 shrink-0 transition-transform', keptOpen && 'rotate-90')" /> {{ t("recover.group") }} <span class="tabular-nums">{{ store.wsKept.length }}</span></button>
        <template v-if="keptOpen">
          <div v-for="s in keptShown" :key="`${s.agent}/${s.id}`" :class="cn('group relative hover:bg-accent/50', isShown(s) && 'bg-accent hover:bg-accent')" @contextmenu="keptMenu($event, s)">
            <button type="button" class="flex w-full items-start gap-1.5 py-1.5 pl-[26px] pr-10 text-left" @click="follow(s)">
              <AgentIcon :agent="s.agent" class="mt-[3px] size-3.5 shrink-0" />
              <span class="min-w-0 flex-1"><span class="block truncate text-[0.8125rem]">{{ s.title }}</span><span class="block truncate text-[0.6875rem] text-muted-foreground" :title="s.at ?? s.cwd">{{ ago(s.updatedAt) || t("sessionPicker.justNow") }} · {{ where(s) }}</span></span>
            </button>
            <button type="button" class="absolute right-2 top-2 grid size-6 place-items-center rounded text-muted-foreground hover:bg-accent hover:text-foreground" :title="t('sessionPicker.actions')" :aria-label="t('sessionPicker.actionsFor', { title: s.title })" @click="keptMenu($event, s)"><Ellipsis class="size-4" /></button>
          </div>
          <button v-if="store.wsKept.length > MANY && !allKept" type="button" class="w-full py-1.5 pl-[26px] text-left text-xs text-muted-foreground underline" @click="allKept = true">{{ t("recover.showAll", { count: store.wsKept.length }) }}</button>
        </template>
        <div v-if="outside.length" class="pb-1 pl-[26px] pt-3 text-xs text-muted-foreground">{{ t("recover.outside") }}</div>
        <div v-for="s in outside" :key="`${s.agent}/${s.id}`" :class="cn('group relative hover:bg-accent/50', isShown(s) && 'bg-accent hover:bg-accent')">
          <button type="button" class="flex w-full items-start gap-1.5 py-1.5 pl-[26px] pr-3 text-left" :title="t('recover.followIn', { agent: agentName(s.agent) })" @click="follow(s)">
            <AgentIcon :agent="s.agent" class="mt-[3px] size-3.5 shrink-0" />
            <span class="min-w-0 flex-1"><span class="block truncate pr-16 text-[0.8125rem]">{{ s.title }}</span><span class="block truncate text-[0.6875rem] text-muted-foreground" :title="s.at ?? s.cwd">{{ ago(s.updatedAt) || t("sessionPicker.justNow") }} · {{ where(s) }}{{ s.worktree ? ` · ${t("explorer.worktree", 1)}` : "" }}</span></span>
          </button>
          <button v-if="s.maalemSession" type="button" class="absolute right-2 top-1.5 rounded px-1.5 py-0.5 text-[0.6875rem] text-muted-foreground hover:bg-accent hover:text-foreground" :title="t('folders.importedTitle')" @click="pick(s.maalemSession)">{{ t("folders.imported") }}</button>
          <button v-else type="button" class="absolute right-2 top-1.5 rounded border bg-background px-1.5 py-0.5 text-[0.6875rem] text-muted-foreground hover:bg-accent hover:text-foreground" :title="t('folders.importTitle')" :aria-label="t('folders.importNamed', { title: s.title })" @click="follow(s, true)">{{ t("recover.resumeGo") }}</button>
        </div>
        <button v-if="store.withHistory.length" type="button" class="w-full py-2 pl-[26px] pr-3 text-left text-xs text-muted-foreground underline hover:text-foreground" @click="recoverPage">{{ t("recover.link") }}</button>
      </template>
    </div>
  </div>
</template>
