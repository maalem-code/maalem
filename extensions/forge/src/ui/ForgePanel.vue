<script setup lang="ts">
import SelectMenu from "@/components/SelectMenu.vue";
import { ExternalLink, GitMerge, GitPullRequest, MessageSquarePlus, RefreshCw } from "@lucide/vue";
import type { UiApi } from "@maalem/ext-api";
import { computed, onActivated, onBeforeUnmount, onDeactivated, onMounted, reactive, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import HighlightedLine from "@/components/HighlightedLine.vue";
import Markdown from "@/components/Markdown.vue";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { formatTag } from "@/i18n";
import { type DiffFile, parseDiff } from "@/lib/diff";
import { highlightDiffFile, type ThemedToken } from "@/lib/highlight";
import { cn } from "@/lib/utils";
import type { Capabilities, MergeMethod, PrComment, PrDetail, PrSummary } from "../model";

/** The pull request panel shared by the GitHub and GitLab extensions: same model, same messages (see ../daemon.ts). */
const { t } = useI18n();
const props = defineProps<{ api: UiApi }>();
const api = props.api;

const repos = computed(() => api.workspaceRepos());
const repoId = ref("");
watch(repos, (list) => { if (!list.some((r) => r.id === repoId.value)) repoId.value = list[0]?.id ?? ""; }, { immediate: true });

/** Open pull requests of each repository, so one sees where they are; the one with the most opens unless the person chose. */
const counts = reactive<Record<string, number>>({});
let chosen = false; // or something was opened: from then on the page never changes repository by itself
function choose(id: string) {
  chosen = true;
  repoId.value = id;
}
watch(repos, (list, before) => { if (list.map((r) => r.id).join() === before.map((r) => r.id).join()) return; chosen = false; askCounts(); });
const askCounts = () => { for (const r of repos.value) if (r.id !== repoId.value) api.send("list", { repo: r.id, state: "open", count: true }); };
const state = ref<"open" | "closed" | "all">("open");
const prs = ref<PrSummary[]>([]);
const caps = ref<Capabilities>({ requestChanges: true, mergeMethods: ["merge"] });
const canAdmin = ref(false);
const unavailable = ref("");
const loading = ref(false);
const listed = ref(false);
const selected = ref<number | null>(null);
const pr = ref<PrDetail | null>(null);
const tab = ref<"conversation" | "files">("conversation");
const diffFiles = ref<DiffFile[]>([]);
const diffTruncated = ref(false);
const diffTokens = reactive<Record<string, (ThemedToken[] | null)[]>>({});
const text = ref("");
const busy = ref(false);
const method = ref<MergeMethod>("merge");
// the line being commented: "path:side:line"
const inlineAt = ref("");
const inlineText = ref("");

const STATE_CLASS: Record<string, string> = { open: "border-emerald-500/50 text-emerald-300", merged: "border-violet-500/50 text-violet-300", closed: "border-red-500/50 text-red-300" };
const stateLabel = (state: string) => t(`forgePanel.state.${state}`);
const verdictLabel = (verdict: string) => t(`forgePanel.verdict.${verdict}`);
const CHECK_DOT: Record<string, string> = { success: "bg-emerald-500", failure: "bg-red-500", pending: "bg-amber-400 animate-pulse", neutral: "bg-muted-foreground/50" };

function ago(ms: number): string {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 90) return t("extAgo.now");
  if (s < 3600) return t("extAgo.min", { n: Math.round(s / 60) });
  if (s < 86400) return t("extAgo.hour", { n: Math.round(s / 3600) });
  if (s < 86400 * 60) return t("extAgo.day", { n: Math.round(s / 86400) });
  return t("extAgo.month", { n: Math.round(s / 86400 / 30) });
}
const full = (ms: number) => new Date(ms).toLocaleString(formatTag.value);

const inlineByLine = computed(() => {
  const map = new Map<string, PrComment[]>();
  for (const c of pr.value?.comments ?? []) {
    if (c.kind !== "inline" || !c.path || !c.line) continue;
    const key = `${c.path}:${c.side ?? "new"}:${c.line}`;
    map.set(key, [...(map.get(key) ?? []), c]);
  }
  return map;
});
const timeline = computed(() => (pr.value?.comments ?? []).filter((c) => c.kind !== "inline"));
const inlineList = computed(() => (pr.value?.comments ?? []).filter((c) => c.kind === "inline"));
const checksSummary = computed(() => {
  const cs = pr.value?.checks ?? [];
  return { failed: cs.filter((c) => c.status === "failure").length, pending: cs.filter((c) => c.status === "pending").length };
});

// ---- messages from the daemon half ----
const unsub = [
  api.on("list", (d) => {
    const m = d as { repo: string; state: string; prs: PrSummary[]; capabilities: Capabilities; canAdmin: boolean };
    if (m.state === "open") counts[m.repo] = m.prs.length;
    if (!chosen && !selected.value && state.value === "open") {
      const most = [...repos.value].sort((a, b) => (counts[b.id] ?? 0) - (counts[a.id] ?? 0))[0];
      if (most && (counts[most.id] ?? 0) > (counts[repoId.value] ?? 0)) return void (repoId.value = most.id); // asks for its list
    }
    if (m.repo !== repoId.value || m.state !== state.value) return;
    loading.value = false; listed.value = true; unavailable.value = "";
    prs.value = m.prs; caps.value = m.capabilities; canAdmin.value = m.canAdmin;
    if (!m.capabilities.mergeMethods.includes(method.value)) method.value = m.capabilities.mergeMethods[0] ?? "merge";
  }),
  api.on("unavailable", (d) => {
    const m = d as { repo: string; reason: string };
    if (m.repo === repoId.value) { loading.value = false; listed.value = true; unavailable.value = m.reason; prs.value = []; }
  }),
  api.on("detail", (d) => {
    const m = d as { repo: string; pr: PrDetail };
    if (m.repo === repoId.value && m.pr.number === selected.value) pr.value = m.pr;
  }),
  api.on("diff", async (d) => {
    const m = d as { repo: string; number: number; text: string; truncated: boolean };
    if (m.repo !== repoId.value || m.number !== selected.value) return;
    const files = parseDiff(m.text);
    diffFiles.value = files;
    diffTruncated.value = m.truncated;
    for (const f of files.slice(0, 10)) {
      if (f.lines.length > 3000) continue;
      const toks = await highlightDiffFile(f);
      if (selected.value === m.number) diffTokens[`${m.number}:${f.path}`] = toks;
    }
  }),
  api.on("done", (d) => {
    const m = d as { repo: string; number: number; action: string };
    busy.value = false;
    if (m.repo !== repoId.value) return;
    const known = ["comment", "inline", "approve", "request_changes", "comment_review", "merge", "close"];
    api.toast.success(known.includes(m.action) ? t(`forgePanel.done.${m.action}`) : t("forgePanel.done.other"));
    text.value = ""; inlineAt.value = ""; inlineText.value = "";
    loadList();
    if (selected.value === m.number) { loadDetail(m.number); if (tab.value === "files") loadDiff(m.number); }
  }),
];

const loadList = () => { if (!repoId.value) return; loading.value = true; api.send("list", { repo: repoId.value, state: state.value }); setTimeout(() => (loading.value = false), 10000); };
const loadDetail = (n: number) => api.send("detail", { repo: repoId.value, number: n });
const loadDiff = (n: number) => api.send("diff", { repo: repoId.value, number: n });

function open(n: number) {
  chosen = true;
  selected.value = n; pr.value = null; tab.value = "conversation"; diffFiles.value = []; text.value = ""; inlineAt.value = "";
  loadDetail(n);
}
function setTab(next: "conversation" | "files") {
  tab.value = next;
  if (next === "files" && selected.value && !diffFiles.value.length) loadDiff(selected.value);
}
function act(type: string, data: Record<string, unknown>) {
  if (!selected.value) return;
  busy.value = true;
  setTimeout(() => (busy.value = false), 15000);
  api.send(type, { repo: repoId.value, number: selected.value, ...data });
}
const comment = () => text.value.trim() && act("comment", { body: text.value });
const review = (verdict: "approve" | "request_changes" | "comment") => act("review", { verdict, body: text.value });
function merge() {
  if (pr.value && confirm(t("forgePanel.confirmMerge", { number: pr.value.number, title: pr.value.title, method: method.value, base: pr.value.base }))) act("merge", { method: method.value });
}
function close() {
  if (pr.value && confirm(t("forgePanel.confirmClose", { number: pr.value.number, title: pr.value.title }))) act("close", {});
}
function startInline(path: string, side: "old" | "new", line: number) {
  const key = `${path}:${side}:${line}`;
  inlineAt.value = inlineAt.value === key ? "" : key;
  inlineText.value = "";
}
function sendInline(path: string, side: "old" | "new", line: number) {
  if (inlineText.value.trim()) act("inline", { path, side, line, body: inlineText.value });
}

watch(() => api.setting<number>(`${api.extensionId}.pollSeconds`), () => { if (timer) start(); });
watch(repoId, () => { prs.value = []; selected.value = null; pr.value = null; listed.value = false; unavailable.value = ""; loadList(); });
watch(state, () => { prs.value = []; listed.value = false; loadList(); });

// the list and the open pull request follow the forge, gently (API rate limits)
let timer: ReturnType<typeof setInterval> | undefined;
function start() { stop(); loadList(); timer = setInterval(() => { if (document.hidden) return; loadList(); if (selected.value) loadDetail(selected.value); }, Math.max(10, api.setting<number>(`${api.extensionId}.pollSeconds`) ?? 30) * 1000); }
function stop() { if (timer) clearInterval(timer); timer = undefined; }
onMounted(() => { start(); askCounts(); });
onActivated(start);
onDeactivated(stop);
onBeforeUnmount(() => { stop(); unsub.forEach((u) => u()); });

const SIGN: Record<string, string> = { add: "+", del: "−", ctx: " ", hunk: "", meta: "" };
const lineTarget = (l: { type: string; oldNo?: number; newNo?: number }): { side: "old" | "new"; line: number } | null =>
  l.type === "del" && l.oldNo ? { side: "old", line: l.oldNo } : (l.type === "add" || l.type === "ctx") && l.newNo ? { side: "new", line: l.newNo } : null;
</script>

<template>
  <div class="flex h-full min-h-0 flex-col text-sm">
    <div class="window-bar flex flex-wrap items-center gap-2 border-b px-3 py-2">
      <GitPullRequest class="size-4 text-muted-foreground" />
      <button v-for="r in repos" :key="r.id" type="button" :class="cn('h-7 rounded-md border px-2 text-xs', r.id === repoId ? 'bg-accent font-medium' : 'text-muted-foreground hover:bg-accent/50')" :aria-pressed="r.id === repoId" @click="choose(r.id)">{{ r.name }}<span v-if="counts[r.id] !== undefined" class="ml-1.5 tabular-nums">{{ counts[r.id] }}</span></button>
      <SelectMenu :model-value="state" class="h-7" :options="[{ value: 'open', label: t('forgePanel.filterOpen') }, { value: 'closed', label: t('forgePanel.filterClosed') }, { value: 'all', label: t('forgePanel.filterAll') }]" @update:model-value="state = $event as typeof state" />
      <span class="ml-auto text-[0.6875rem] text-muted-foreground" :title="t('forgePanel.accountHint')">{{ t("forgePanel.accountNote") }}</span>
      <Button size="sm" variant="ghost" class="h-7 px-2" :title="t('forgePanel.refresh')" @click="loadList"><RefreshCw :class="cn('size-3.5', loading && 'animate-spin')" /></Button>
    </div>

    <div v-if="!repos.length" class="p-4 text-xs text-muted-foreground">{{ t("forgePanel.noRepo") }}</div>
    <div v-else-if="unavailable" class="p-4 text-xs text-amber-400">{{ t("forgePanel.unavailable", { reason: unavailable }) }}</div>
    <template v-else>
      <!-- list -->
      <div class="flex-[2] overflow-auto border-b" style="min-height: 6rem">
        <div v-if="listed && !prs.length && !loading" class="p-4 text-xs text-muted-foreground">{{ t("forgePanel.noPr") }}</div>
        <ul>
          <li v-for="p in prs" :key="p.number" :class="cn('flex cursor-pointer items-center gap-2 px-3 py-1.5 hover:bg-muted/50', p.number === selected && 'bg-primary/15 hover:bg-primary/15')" @click="open(p.number)">
            <span :class="cn('shrink-0 rounded border px-1.5 text-[0.625rem] leading-4', STATE_CLASS[p.state])">{{ p.draft ? t("forgePanel.draft") : stateLabel(p.state) }}</span>
            <span class="min-w-0 flex-1 truncate">{{ p.title }} <span class="font-mono text-[0.6875rem] text-muted-foreground">#{{ p.number }}</span></span>
            <span class="hidden min-w-0 max-w-[28%] truncate font-mono text-[0.6875rem] text-muted-foreground lg:inline" :title="`${p.head} → ${p.base}`">{{ p.head }} → {{ p.base }}</span>
            <span class="max-w-24 shrink-0 truncate text-xs text-muted-foreground">{{ p.author }}</span>
            <span class="w-14 shrink-0 text-right text-xs text-muted-foreground" :title="full(p.updatedAt)">{{ ago(p.updatedAt) }}</span>
          </li>
        </ul>
      </div>

      <!-- selected pull request -->
      <div class="flex min-h-0 flex-[3] flex-col">
        <div v-if="!selected" class="p-4 text-xs text-muted-foreground">{{ t("forgePanel.pickPr") }}</div>
        <div v-else-if="!pr" class="p-4 text-xs text-muted-foreground">{{ t("common.loading") }}</div>
        <template v-else>
          <div class="border-b px-3 py-2">
            <div class="flex items-start gap-2">
              <span :class="cn('mt-0.5 shrink-0 rounded border px-1.5 text-[0.625rem] leading-4', STATE_CLASS[pr.state])">{{ pr.draft ? t("forgePanel.draft") : stateLabel(pr.state) }}</span>
              <div class="min-w-0 flex-1">
                <div class="break-words font-medium">{{ pr.title }} <span class="font-mono text-xs font-normal text-muted-foreground">#{{ pr.number }}</span></div>
                <div class="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[0.6875rem] text-muted-foreground">
                  <span>{{ pr.author }}</span>
                  <span class="font-mono">{{ pr.head }} → {{ pr.base }}</span>
                  <span v-if="pr.labels.length">{{ pr.labels.join(", ") }}</span>
                  <span v-if="pr.reviewers.length">{{ t("forgePanel.reviewers", { names: pr.reviewers.join(", ") }) }}</span>
                  <span :class="pr.approvals ? 'text-emerald-400' : ''">{{ t("forgePanel.approvals", { count: pr.approvals }, pr.approvals) }}</span>
                  <span v-if="pr.state === 'open'" :class="pr.mergeable === false ? 'text-red-400' : ''">{{ pr.mergeable === null ? t("forgePanel.mergeComputing") : pr.mergeable ? t("forgePanel.mergeable") : t("forgePanel.notMergeable") }}</span>
                  <a :href="pr.url" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1 hover:text-foreground"><ExternalLink class="size-3" />{{ t("forgePanel.openLink") }}</a>
                </div>
                <details v-if="pr.checks.length" class="mt-1 text-[0.6875rem]">
                  <summary :class="cn('cursor-pointer select-none', checksSummary.failed ? 'text-red-400' : checksSummary.pending ? 'text-amber-400' : 'text-emerald-400')">{{ checksSummary.failed ? t("forgePanel.checksFailed", { count: checksSummary.failed }, checksSummary.failed) : checksSummary.pending ? t("forgePanel.checksPending", { count: checksSummary.pending }, checksSummary.pending) : t("forgePanel.checksOk") }} ({{ pr.checks.length }})</summary>
                  <div class="mt-1 flex max-h-28 flex-wrap gap-x-3 gap-y-0.5 overflow-y-auto">
                    <a v-for="(c, i) in pr.checks" :key="i" :href="c.url" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground"><span :class="cn('size-2 rounded-full', CHECK_DOT[c.status])" />{{ c.name }}</a>
                  </div>
                </details>
              </div>
            </div>
            <div class="mt-2 flex gap-1">
              <Button size="sm" :variant="tab === 'conversation' ? 'secondary' : 'ghost'" class="h-7" @click="setTab('conversation')">{{ t("forgePanel.conversation", { count: timeline.length }) }}</Button>
              <Button size="sm" :variant="tab === 'files' ? 'secondary' : 'ghost'" class="h-7" @click="setTab('files')">{{ t("forgePanel.files", { count: pr.files.length }) }}</Button>
            </div>
          </div>

          <div class="min-h-0 flex-1 overflow-auto">
            <!-- conversation -->
            <div v-if="tab === 'conversation'" class="flex flex-col gap-3 p-3">
              <div v-if="pr.body" class="rounded-lg border p-3 text-sm"><Markdown :text="pr.body" /></div>
              <div v-for="c in timeline" :key="c.id" class="rounded-lg border p-3">
                <div class="mb-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <span class="font-medium text-foreground">{{ c.author }}</span>
                  <span v-if="c.verdict" :class="c.verdict === 'approved' ? 'text-emerald-400' : c.verdict === 'changes_requested' ? 'text-red-400' : ''">{{ verdictLabel(c.verdict) }}</span>
                  <span :title="full(c.createdAt)">{{ ago(c.createdAt) }}</span>
                </div>
                <Markdown v-if="c.body" :text="c.body" />
              </div>
              <div v-if="inlineList.length" class="rounded-lg border">
                <div class="border-b px-3 py-1 text-xs text-muted-foreground">{{ t("forgePanel.codeComments", { count: inlineList.length }) }}</div>
                <div v-for="c in inlineList" :key="c.id" class="border-b p-3 last:border-0">
                  <div class="mb-1 text-xs text-muted-foreground"><span class="font-medium text-foreground">{{ c.author }}</span> · <span class="font-mono">{{ c.path }}:{{ c.line }}</span> · {{ ago(c.createdAt) }}</div>
                  <Markdown :text="c.body" />
                </div>
              </div>

              <div v-if="pr.state === 'open'" class="rounded-lg border p-3">
                <Textarea v-model="text" rows="3" :placeholder="t('forgePanel.commentPlaceholder')" class="text-sm" />
                <div class="mt-2 flex flex-wrap items-center gap-2">
                  <Button size="sm" :disabled="busy || !text.trim()" @click="comment">{{ t("forgePanel.comment") }}</Button>
                  <Button size="sm" variant="secondary" :disabled="busy" :title="t('forgePanel.approveHint')" @click="review('approve')">{{ t("forgePanel.approve") }}</Button>
                  <Button v-if="caps.requestChanges" size="sm" variant="secondary" :disabled="busy || !text.trim()" @click="review('request_changes')">{{ t("forgePanel.requestChanges") }}</Button>
                  <span class="ml-auto" />
                  <template v-if="canAdmin">
                    <SelectMenu :model-value="method" :options="caps.mergeMethods.map((m) => ({ value: m, label: m }))" @update:model-value="method = $event as MergeMethod" />
                    <Button size="sm" :disabled="busy || pr.mergeable === false" @click="merge"><GitMerge class="size-4" /> {{ t("forgePanel.merge") }}</Button>
                    <Button size="sm" variant="ghost" class="text-red-400" :disabled="busy" @click="close">{{ t("forgePanel.close") }}</Button>
                  </template>
                  <span v-else class="text-[0.6875rem] text-muted-foreground">{{ t("forgePanel.adminOnly") }}</span>
                </div>
              </div>
            </div>

            <!-- files -->
            <div v-else class="font-mono text-xs">
              <div v-if="!diffFiles.length" class="p-3 text-muted-foreground">{{ t("common.loading") }}</div>
              <div v-for="f in diffFiles" :key="f.path" class="mb-3 min-w-max">
                <div class="sticky top-0 z-10 flex gap-2 border-b bg-muted px-3 py-1"><span class="font-semibold">{{ f.path }}</span><span class="text-emerald-400">+{{ f.adds }}</span><span class="text-red-400">−{{ f.dels }}</span></div>
                <template v-for="(l, i) in f.lines" :key="i">
                  <div :class="cn('group flex', l.type === 'add' && 'bg-emerald-500/10', l.type === 'del' && 'bg-red-500/10', l.type === 'hunk' && 'bg-sky-500/10 text-sky-300', l.type === 'meta' && 'text-muted-foreground')">
                    <span class="w-10 shrink-0 select-none px-1 text-right text-muted-foreground/60">{{ l.oldNo ?? "" }}</span>
                    <span class="relative w-10 shrink-0 select-none px-1 text-right text-muted-foreground/60">
                      {{ l.newNo ?? "" }}
                      <button v-if="pr.state === 'open' && lineTarget(l)" class="absolute left-0 top-0 hidden size-4 items-center justify-center rounded bg-primary text-primary-foreground group-hover:flex" :title="t('forgePanel.commentLine')" @click="startInline(f.path, lineTarget(l)!.side, lineTarget(l)!.line)"><MessageSquarePlus class="size-3" /></button>
                    </span>
                    <span class="w-4 shrink-0 select-none text-center">{{ SIGN[l.type] }}</span>
                    <span class="whitespace-pre pr-4"><HighlightedLine :tokens="diffTokens[`${pr.number}:${f.path}`]?.[i]" :text="l.text" /></span>
                  </div>
                  <template v-if="lineTarget(l)">
                    <div v-for="c in inlineByLine.get(`${f.path}:${lineTarget(l)!.side}:${lineTarget(l)!.line}`) ?? []" :key="c.id" class="ml-24 max-w-[48rem] whitespace-normal border-l-2 border-primary/60 bg-muted/40 px-3 py-2 font-sans text-sm">
                      <div class="mb-1 text-xs text-muted-foreground"><span class="font-medium text-foreground">{{ c.author }}</span> · {{ ago(c.createdAt) }}</div>
                      <Markdown :text="c.body" />
                    </div>
                    <div v-if="inlineAt === `${f.path}:${lineTarget(l)!.side}:${lineTarget(l)!.line}`" class="ml-24 max-w-[48rem] whitespace-normal border-l-2 border-primary bg-muted/40 p-2 font-sans">
                      <Textarea v-model="inlineText" rows="2" :placeholder="t('forgePanel.commentLinePlaceholder')" class="text-sm" />
                      <div class="mt-1 flex gap-2"><Button size="sm" :disabled="busy || !inlineText.trim()" @click="sendInline(f.path, lineTarget(l)!.side, lineTarget(l)!.line)">{{ t("forgePanel.comment") }}</Button><Button size="sm" variant="ghost" @click="inlineAt = ''">{{ t("common.cancel") }}</Button></div>
                    </div>
                  </template>
                </template>
              </div>
              <div v-if="diffTruncated" class="p-3 text-amber-400">{{ t("forgePanel.diffTruncated") }}</div>
            </div>
          </div>
        </template>
      </div>
    </template>
  </div>
</template>
