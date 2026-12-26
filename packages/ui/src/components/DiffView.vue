<script setup lang="ts">
import { DEFAULT_AGENT } from "@maalem/protocol";
import AgentSelect from "./AgentSelect.vue";
import { Bot, Check, ChevronDown, FileDiff, MessageSquarePlus, RotateCcw, Send, X } from "@lucide/vue";
import { computed, nextTick, reactive, ref, shallowReactive, watch } from "vue";
import { useI18n } from "vue-i18n";
import ChecksPanel from "./ChecksPanel.vue";
import ReviewScopeBar from "./ReviewScopeBar.vue";
import ReviewTree from "./ReviewTree.vue";
import SideColumn from "./SideColumn.vue";
import DiffLines from "./DiffLines.vue";
import WhenNear from "./WhenNear.vue";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { type DiffFile, type DiffLine, parseDiff } from "@/lib/diff";
import { highlightDiffFile, type ThemedToken } from "@/lib/highlight";
import { anchorComments, lineKey } from "@/lib/review";
import { isMobile } from "@/lib/mobile";
import { cn } from "@/lib/utils";
import AgentIcon from "./AgentIcon.vue";
import { useMaalem } from "@/stores/maalem";

const { t } = useI18n();
const store = useMaalem();
// "all" is the diff the daemon keeps pushing; a narrower scope is asked for, again whenever that one moves
const whole = computed(() => (store.selectedId ? store.diffs[store.selectedId] : undefined));
const turns = computed(() => (store.selectedId ? (store.events[store.selectedId] ?? []).filter((e) => e.kind === "turn_changes") : []));
const scope = computed(() => store.reviewScope.scope);
const seq = computed(() => (scope.value === "turn" ? store.reviewScope.seq ?? turns.value.at(-1)?.seq : undefined));
type Narrow = Awaited<ReturnType<typeof store.reviewDiff>> & { key: string };
const narrow = ref<Narrow | null>(null);
const narrowKey = computed(() => `${store.selectedId}:${scope.value}:${seq.value ?? ""}`);
let asked = 0;
watch(
  [narrowKey, whole],
  async () => {
    const id = store.selectedId;
    if (!id || (scope.value === "turn" && !seq.value)) return void (narrow.value = null);
    const key = narrowKey.value;
    const mine = ++asked;
    const got = await store.reviewDiff(id, scope.value, seq.value);
    if (mine === asked) narrow.value = { ...got, key };
  },
  { immediate: true },
);
const answer = computed(() => (narrow.value?.key === narrowKey.value ? narrow.value : null));
const commits = computed(() => answer.value?.commits ?? []);
const state = computed(() => (scope.value === "all" ? whole.value : scope.value === "turn" && !seq.value ? [] : answer.value?.parts));
// One diff per repository; with several repos, file paths are qualified `<repo>/<path>` (same as the daemon's file API).
const files = computed(() => {
  const parts = state.value ?? [];
  return parts.flatMap((p) => parseDiff(p.diff).map((f) => (parts.length > 1 ? { ...f, path: `${p.mount}/${f.path}` } : f)));
});
const totals = computed(() => ({ adds: files.value.reduce((n, f) => n + f.adds, 0), dels: files.value.reduce((n, f) => n + f.dels, 0) }));

// Syntax colours arrive after the plain diff is shown (progressive enhancement).
// Cache key = path + content hash, so an edit that keeps the same +/- counts is still re-highlighted.
const tokens = shallowReactive<Record<string, (ThemedToken[] | null)[]>>({});
/** The file each was coloured from ("" = its diff alone): coloured again when it is read, or read again. */
const colouredFrom = new Map<string, string>();

function fingerprint(f: DiffFile): string {
  let h = 2166136261;
  for (const l of f.lines) for (let i = 0; i < l.text.length; i++) h = Math.imul(h ^ l.text.charCodeAt(i), 16777619);
  return `${f.path}|${f.lines.length}|${h >>> 0}`;
}
const keyOf = new WeakMap<DiffFile, string>();

// A session can change a hundred files: only those that came near the screen are drawn and coloured. All of them at once are more
// than a hundred thousand elements, and every resize of a panel then takes a quarter of a second.
const near = reactive(new Set<string>());
watch(() => `${store.selectedId}:${store.reviewScope.scope}:${store.reviewScope.seq}`, () => near.clear()); // before the colours below: another session starts from its own first files
const heightOf = (f: DiffFile) => f.lines.length * 20 + 8;


// ---- review comments
interface Anchor { path: string; side: "old" | "new"; line: number; lineText: string }
const draft = ref<Anchor | null>(null);
const draftText = ref("");
const general = ref("");

function anchorOf(path: string, l: DiffLine): Anchor | null {
  if (l.type === "del" && l.oldNo) return { path, side: "old", line: l.oldNo, lineText: l.text };
  if ((l.type === "add" || l.type === "ctx") && l.newNo) return { path, side: "new", line: l.newNo, lineText: l.text };
  return null;
}
const sameAnchor = (a: Anchor | null, b: Anchor | null) => !!a && !!b && a.path === b.path && a.side === b.side && a.line === b.line;

const showResolved = ref(false);
const visible = computed(() => store.sessionComments.filter((c) => showResolved.value || c.status !== "resolved"));
const anchored = computed(() => anchorComments(files.value, visible.value));
// a comment on a line that another scope shows is not an orphan: only the whole session's diff can say a line is gone
const orphans = computed(() => anchorComments((whole.value ?? []).flatMap((p) => parseDiff(p.diff).map((f) => ({ ...f, path: (whole.value?.length ?? 0) > 1 ? `${p.mount}/${f.path}` : f.path }))), visible.value).orphans);
const commentsAt = (path: string, i: number) => anchored.value.at.get(lineKey(path, i)) ?? [];
// reviewer agents: another session reads this diff and proposes comments for a person to triage
const reviewers = computed(() => store.sessions.filter((s) => s.reviewOf === store.selectedId));
const reviewAgent = ref("");
const usableAgents = computed(() => store.agents.filter((a) => a.available));
watch(usableAgents, (l) => { if (!l.some((a) => a.id === reviewAgent.value)) reviewAgent.value = l.find((a) => a.id === store.setting<string>("sessions.defaultAgent"))?.id ?? l.find((a) => a.id === DEFAULT_AGENT)?.id ?? l[0]?.id ?? ""; }, { immediate: true });
const reviewing = computed(() => reviewers.value.some((s) => s.state === "working" || s.state === "starting"));
const canReview = computed(() => !!store.selected && !store.selected.reviewOf && (store.selected.state === "idle" || store.selected.state === "suspended") && !reviewing.value);
const acceptAll = () => store.proposedComments.forEach((c) => store.setCommentStatus(c.id, "open"));
const resolvedCount = computed(() => store.sessionComments.filter((c) => c.status === "resolved").length);

function startDraft(a: Anchor) {
  draft.value = a;
  draftText.value = "";
}
function saveDraft() {
  if (!draft.value || !draftText.value.trim()) return;
  store.addComment({ ...draft.value, text: draftText.value.trim() });
  draft.value = null;
}
// The agent can't take a new prompt while it works or waits on an approval.
const canSend = computed(() => store.selected?.state === "idle" || store.selected?.state === "suspended");
function sendReview() {
  store.sendReview(general.value);
  general.value = "";
}
// Switching session drops an unsaved draft: it would point at another worktree.
watch(() => store.selectedId, () => (draft.value = null));

// the tree jumps to a file's diff
async function goto(path: string) {
  near.add(path);
  await nextTick();
  // at once: a smooth scroll would go past, and draw, every file on the way
  document.getElementById(`diff-${path}`)?.scrollIntoView({ block: "start" });
}

// the files whose surroundings were asked for: read then, and again when the agent changes them
const needed = reactive(new Set<string>());
const key = (path: string) => `${store.selectedId}\0${path}`;
function need(path: string) {
  if (!store.selectedId || needed.has(key(path))) return;
  needed.add(key(path));
  store.loadSessionFile(store.selectedId, path);
}
/** The diff each file was last read for: it is read again when its own changes, not at every step of the agent. */
const readFor = new Map<string, string>();
const contentOf = (path: string) => {
  if (!needed.has(key(path))) return undefined; // what was read for another view may be out of date: asked for again
  const c = store.selectedId ? store.sessionFile(store.selectedId, path) : null;
  return c ? (c.binary || c.truncated ? "" : c.content) : undefined; // "": too large to unfold
};
watch(
  [files, () => files.value.map((f) => (near.has(f.path) ? contentOf(f.path) : undefined))],
  ([fs, contents]) => {
    const sid = store.selectedId;
    fs.forEach((f, i) => {
      if (!sid || !near.has(f.path)) return;
      const id = fingerprint(f);
      keyOf.set(f, id);
      // a new or deleted file is whole in its diff
      if (f.status !== "added" && f.status !== "deleted" && f.lines.length) need(f.path);
      if (needed.has(key(f.path)) && readFor.get(key(f.path)) !== id) {
        if (readFor.has(key(f.path))) store.loadSessionFile(sid, f.path);
        readFor.set(key(f.path), id);
      }
      const from = contents[i] ?? "";
      if (colouredFrom.get(id) === from) return;
      colouredFrom.set(id, from);
      void highlightDiffFile(f, from).then((x) => { if (colouredFrom.get(id) === from) tokens[id] = x; }).catch(() => {});
    });
  },
  { immediate: true },
);
</script>

<template>
  <div class="flex h-full min-h-0">
  <SideColumn name="review">
  <template v-if="files.length && !isMobile" #side><ReviewTree :files="files" @goto="goto" /></template>
  <div data-scroller class="min-h-0 min-w-0 flex-1 overflow-y-auto">
    <div v-if="store.wsChecks.length" class="px-4 pt-3"><ChecksPanel /></div>
    <ReviewScopeBar :scope="scope" :seq="seq" :turns="turns" :commits="commits" />
    <p v-if="!state" class="p-4 text-sm text-muted-foreground">{{ t("diffView.loading") }}</p>
    <p v-else-if="answer?.error && scope !== 'all'" class="p-4 text-sm text-red-400">{{ answer.error }}</p>
    <div v-else-if="!files.length && !store.sessionComments.length" class="grid place-items-center p-10 text-center text-sm text-muted-foreground">
      {{ scope === "turn" && !turns.length ? t("reviewScope.noTurn") : scope === "pending" && commits.length ? t("reviewScope.noPending") : t("diffView.noChanges") }}
    </div>
    <div v-else class="flex flex-col">
      <div class="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2 text-xs text-muted-foreground">
        <FileDiff class="size-4" /> {{ t("diffView.files", { count: files.length }) }}
        <span class="font-mono text-emerald-400">+{{ totals.adds }}</span>
        <span class="font-mono text-red-400">−{{ totals.dels }}</span>
        <div v-if="!store.selected?.reviewOf" class="ml-auto flex items-center gap-1.5">
          <AgentSelect v-if="usableAgents.length > 1" v-model="reviewAgent" :agents="usableAgents" :title="t('diffView.reviewerAgent')" class="!h-7 w-44" />
          <Button size="sm" variant="outline" class="h-7" :disabled="!canReview" :title="reviewing ? t('diffView.reviewRunningTitle') : t('diffView.reviewByAgentTitle')" @click="store.startReview(reviewAgent)"><Bot class="size-4" /> {{ reviewing ? t("diffView.reviewRunning") : t("diffView.reviewByAgent") }}</Button>
        </div>
        <span v-else class="ml-auto text-xs">{{ t("diffView.reviewerSession") }}</span>
      </div>
      <div v-if="reviewers.length" class="flex flex-wrap items-center gap-2 px-4 pb-2 text-xs text-muted-foreground">
        {{ t("diffView.reviews") }}
        <button v-for="r in reviewers" :key="r.id" type="button" class="flex items-center gap-1 rounded border px-1.5 py-0.5 hover:bg-accent" @click="store.select(r.id)"><AgentIcon :agent="r.agent" /> {{ store.agents.find((a) => a.id === r.agent)?.label ?? r.agent }} · {{ r.state === "working" || r.state === "starting" ? t("diffView.working") : t("diffView.done") }}</button>
      </div>
      <div v-if="store.sessionComments.length" class="sticky top-2 z-20 mx-4 mb-3 flex flex-col gap-2 rounded-lg border bg-card/95 p-3 shadow-lg backdrop-blur">
        <div class="flex flex-wrap items-center gap-2 text-sm">
          <MessageSquarePlus class="size-4 text-amber-400" />
          <span v-if="store.proposedComments.length" class="flex items-center gap-1.5 rounded bg-violet-500/15 px-1.5 py-0.5 text-violet-300"><Bot class="size-3.5" /> {{ t("diffView.proposedByAgent", { count: store.proposedComments.length }) }} <button type="button" class="underline" @click="acceptAll">{{ t("diffView.acceptAll") }}</button></span>
          <span>{{ t("diffView.toSend", { count: store.openComments.length }) }}</span>
          <span class="text-muted-foreground">· {{ t("diffView.sent", { count: store.sessionComments.filter((c) => c.status === "sent").length }) }}</span>
          <label v-if="resolvedCount" class="ml-auto flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
            <input v-model="showResolved" type="checkbox" class="accent-primary" /> {{ t("diffView.showResolved", { count: resolvedCount }) }}
          </label>
        </div>
        <template v-if="store.openComments.length">
          <Textarea v-model="general" rows="2" :placeholder="t('diffView.generalPlaceholder')" class="min-h-0 text-sm" />
          <div class="flex items-center justify-end gap-3">
            <span v-if="!canSend" class="text-xs text-muted-foreground">{{ t("diffView.agentMustBeIdle") }}</span>
            <Button size="sm" :disabled="!canSend" @click="sendReview"><Send class="size-4" /> {{ t("diffView.sendReview") }}</Button>
          </div>
        </template>
        <div v-if="orphans.length" class="flex flex-col gap-1.5 border-t pt-2">
          <p class="text-xs text-muted-foreground">{{ t("diffView.orphans") }}</p>
          <div v-for="c in orphans" :key="c.id" class="flex items-start gap-2 rounded border bg-muted/30 px-2 py-1.5 text-xs">
            <div class="min-w-0 flex-1">
              <p class="truncate font-mono text-muted-foreground">{{ c.path }}:{{ c.line }} · {{ c.lineText.trim() }}</p>
              <p v-if="c.author" class="text-[0.6875rem] text-muted-foreground">{{ store.userName(c.author) }}</p>
              <p class="whitespace-pre-wrap break-words text-sm">{{ c.text }}</p>
            </div>
            <Badge variant="outline" class="text-[0.625rem]">{{ c.status === "proposed" ? t("diffView.statusProposed") : c.status === "sent" ? t("diffView.statusSent") : c.status === "resolved" ? t("diffView.statusResolved") : t("diffView.statusOpen") }}</Badge>
            <template v-if="c.status === 'proposed'">
                  <button type="button" class="flex shrink-0 items-center gap-1 self-start whitespace-nowrap rounded border px-1.5 py-0.5 text-[0.6875rem] text-emerald-400 hover:bg-accent" :title="t('diffView.acceptTitle')" @click="store.setCommentStatus(c.id, 'open')"><Check class="size-3.5" /> {{ t("diffView.accept") }}</button>
                  <button type="button" class="flex shrink-0 items-center gap-1 self-start whitespace-nowrap rounded border px-1.5 py-0.5 text-[0.6875rem] text-muted-foreground hover:bg-accent" :title="t('diffView.dismissTitle')" @click="store.setCommentStatus(c.id, 'resolved')"><X class="size-3.5" /> {{ t("diffView.dismiss") }}</button>
                </template>
                <button v-else-if="c.status !== 'resolved'" type="button" class="text-muted-foreground hover:text-foreground" :title="t('diffView.markResolved')" @click="store.setCommentStatus(c.id, 'resolved')"><Check class="size-4" /></button>
            <button v-else type="button" class="text-muted-foreground hover:text-foreground" :title="t('diffView.reopen')" @click="store.setCommentStatus(c.id, 'open')"><RotateCcw class="size-4" /></button>
            <button type="button" class="text-muted-foreground hover:text-foreground" :title="t('diffView.remove')" @click="store.removeComment(c.id)"><X class="size-4" /></button>
          </div>
        </div>
      </div>
      <Collapsible v-for="f in files" :id="`diff-${f.path}`" :key="`${narrowKey}:${f.path}`" default-open class="border-t">
        <CollapsibleTrigger class="group/file sticky top-0 z-10 flex h-8 w-full items-center gap-2 bg-background/95 px-4 text-left font-mono text-xs backdrop-blur hover:bg-accent">
          <ChevronDown class="size-3.5 shrink-0 text-muted-foreground transition-transform group-data-[state=closed]/file:-rotate-90" />
          <span class="min-w-0 truncate">{{ f.path }}</span>
          <span v-if="f.status !== 'modified'" class="shrink-0 font-sans text-muted-foreground">{{ t(`diffView.status.${f.status}`) }}</span>
          <span class="ml-auto shrink-0 tabular-nums text-muted-foreground"><span v-if="f.adds" class="text-emerald-400/80">+{{ f.adds }}</span> <span v-if="f.dels" class="text-red-400/80">−{{ f.dels }}</span></span>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <WhenNear :on="near.has(f.path)" :height="heightOf(f)" @near="near.add(f.path)">
          <DiffLines :file="f" :content="contentOf(f.path)" :tokens="tokens[keyOf.get(f) ?? '']" @need="need(f.path)">
            <template #gutter="{ line }">
              <button v-if="anchorOf(f.path, line)" type="button" class="absolute left-0.5 top-0.5 hidden size-4 items-center justify-center rounded text-muted-foreground hover:bg-primary hover:text-primary-foreground group-hover:flex" :title="t('diffView.commentLine')" @click="startDraft(anchorOf(f.path, line)!)"><MessageSquarePlus class="size-3" /></button>
            </template>
            <template #after="{ line, at }">
              <div
                v-for="{ comment: c, moved } in commentsAt(f.path, at)"
                :key="c.id"
                :class="cn('flex gap-2 border-y px-4 py-2 font-sans text-sm', c.status === 'proposed' ? 'border-violet-500/40 bg-violet-500/10' : c.status === 'open' ? 'border-amber-500/30 bg-amber-500/10' : c.status === 'sent' ? 'border-sky-500/30 bg-sky-500/10' : 'border-border bg-muted/30 opacity-70')"
              >
                <MessageSquarePlus class="mt-0.5 size-4 shrink-0" :class="c.status === 'proposed' ? 'text-violet-400' : c.status === 'open' ? 'text-amber-400' : c.status === 'sent' ? 'text-sky-400' : 'text-muted-foreground'" />
                <div class="min-w-0 flex-1">
                  <p v-if="c.author" class="text-[0.6875rem] text-muted-foreground">{{ store.userName(c.author) }}</p>
                  <p class="whitespace-pre-wrap break-words">{{ c.text }}</p>
                  <p v-if="moved" class="mt-0.5 text-[0.6875rem] text-muted-foreground">{{ t("diffView.lineMoved", { line: c.line }) }}</p>
                </div>
                <Badge variant="outline" class="h-5 text-[0.625rem]">{{ c.status === "proposed" ? t("diffView.statusProposed") : c.status === "sent" ? t("diffView.statusSent") : c.status === "resolved" ? t("diffView.statusResolved") : t("diffView.statusOpen") }}</Badge>
                <template v-if="c.status === 'proposed'">
                  <button type="button" class="flex shrink-0 items-center gap-1 self-start whitespace-nowrap rounded border px-1.5 py-0.5 text-[0.6875rem] text-emerald-400 hover:bg-accent" :title="t('diffView.acceptTitle')" @click="store.setCommentStatus(c.id, 'open')"><Check class="size-3.5" /> {{ t("diffView.accept") }}</button>
                  <button type="button" class="flex shrink-0 items-center gap-1 self-start whitespace-nowrap rounded border px-1.5 py-0.5 text-[0.6875rem] text-muted-foreground hover:bg-accent" :title="t('diffView.dismissTitle')" @click="store.setCommentStatus(c.id, 'resolved')"><X class="size-3.5" /> {{ t("diffView.dismiss") }}</button>
                </template>
                <button v-else-if="c.status !== 'resolved'" type="button" class="text-muted-foreground hover:text-foreground" :title="t('diffView.markResolved')" @click="store.setCommentStatus(c.id, 'resolved')"><Check class="size-4" /></button>
                <button v-else type="button" class="text-muted-foreground hover:text-foreground" :title="t('diffView.reopen')" @click="store.setCommentStatus(c.id, 'open')"><RotateCcw class="size-4" /></button>
                <button type="button" class="text-muted-foreground hover:text-foreground" :title="t('diffView.remove')" @click="store.removeComment(c.id)"><X class="size-4" /></button>
              </div>
              <div v-if="sameAnchor(draft, anchorOf(f.path, line))" class="flex flex-col gap-2 border-y bg-muted/40 px-4 py-3 font-sans">
                <Textarea v-model="draftText" rows="3" autofocus :placeholder="t('diffView.draftPlaceholder')" class="text-sm" @keydown.meta.enter="saveDraft" @keydown.ctrl.enter="saveDraft" @keydown.esc="draft = null" />
                <div class="flex justify-end gap-2">
                  <Button size="sm" variant="ghost" @click="draft = null">{{ t("diffView.cancel") }}</Button>
                  <Button size="sm" :disabled="!draftText.trim()" @click="saveDraft">{{ t("diffView.addToReview") }}</Button>
                </div>
              </div>
            </template>
          </DiffLines>
          </WhenNear>
        </CollapsibleContent>
      </Collapsible>
    </div>
  </div>
  </SideColumn>
  </div>
</template>
