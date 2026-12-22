<script setup lang="ts">
import { Copy, GitBranch, GitCommitHorizontal, RefreshCw } from "@lucide/vue";
import type { UiApi } from "@maalem/ext-api";
import { computed, onActivated, onBeforeUnmount, onDeactivated, onMounted, reactive, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import HighlightedLine from "@/components/HighlightedLine.vue";
import { Button } from "@/components/ui/button";
import { formatTag } from "@/i18n";
import { type DiffFile, parseDiff } from "@/lib/diff";
import { highlightDiffFile, resolveLang, tokenize, type ThemedToken } from "@/lib/highlight";
import { cn } from "@/lib/utils";
import { layoutGraph } from "../graph";

/** Mirrors of what ../daemon.ts answers (the UI cannot import the daemon half). */
interface Ref { name: string; kind: "head" | "branch" | "remote" | "tag"; current?: boolean }
interface Commit { hash: string; parents: string[]; author: string; email: string; time: number; refs: Ref[]; subject: string }
interface FileStat { path: string; adds: number | null; dels: number | null }
interface BlameLine { line: number; hash: string; author: string; time: number; summary: string; text: string }

const { t } = useI18n();
const props = defineProps<{ api: UiApi }>();
const api = props.api;

const PAGE = 200;
const ROW = 26;
const LANE = 14;
const COLORS = ["#58a6ff", "#3fb950", "#d29922", "#f778ba", "#a371f7", "#ff7b72", "#39c5cf", "#e3b341"];

const repos = computed(() => api.workspaceRepos());
const repoId = ref("");
watch(repos, (list) => { if (!list.some((r) => r.id === repoId.value)) repoId.value = list[0]?.id ?? ""; }, { immediate: true });

const commits = ref<Commit[]>([]);
const hasMore = ref(false);
const remoteUrls = ref<string[]>([]);
const error = ref("");
const loading = ref(false);
const selected = ref("");
const detail = ref<{ body: string; files: FileStat[] } | null>(null);
const mode = ref<"diff" | "blame">("diff");
const activeFile = ref<string | null>(null); // null = the whole commit
const diffFiles = ref<DiffFile[]>([]);
const diffTruncated = ref(false);
const diffTokens = reactive<Record<string, (ThemedToken[] | null)[]>>({});
const allFiles = ref<string[]>([]);
const blame = ref<BlameLine[]>([]);
const blameTokens = ref<(ThemedToken[] | null)[]>([]);
const blameTruncated = ref(false);
const blameLoading = ref(false);

const graph = computed(() => layoutGraph(commits.value));
const graphWidth = computed(() => graph.value.lanes * LANE + 6);
const x = (lane: number) => 7 + lane * LANE;
const color = (lane: number) => COLORS[lane % COLORS.length]!;
const current = computed(() => commits.value.find((c) => c.hash === selected.value));
const branchHeads = computed(() => commits.value.flatMap((c) => c.refs.filter((r) => r.kind === "branch" || r.kind === "remote").map((r) => ({ ...r, hash: c.hash }))));

const short = (h: string) => h.slice(0, 7);
function ago(sec: number): string {
  const s = Math.max(0, Date.now() / 1000 - sec);
  if (s < 90) return t("extAgo.now");
  if (s < 3600) return t("extAgo.min", { n: Math.round(s / 60) });
  if (s < 86400) return t("extAgo.hour", { n: Math.round(s / 3600) });
  if (s < 86400 * 14) return t("extAgo.day", { n: Math.round(s / 86400) });
  if (s < 86400 * 60) return t("extAgo.week", { n: Math.round(s / 86400 / 7) });
  if (s < 86400 * 730) return t("extAgo.month", { n: Math.round(s / 86400 / 30) });
  return t("extAgo.year", { n: Math.round(s / 86400 / 365) });
}
const full = (sec: number) => new Date(sec * 1000).toLocaleString(formatTag.value);
const refClass = (r: Ref) =>
  r.kind === "tag" ? "border-amber-500/50 text-amber-400"
  : r.kind === "remote" ? "border-violet-500/50 text-violet-300"
  : r.name.startsWith("maalem/") ? "border-emerald-500/50 text-emerald-300"
  : r.current ? "border-sky-400 bg-sky-500/20 font-semibold text-sky-200"
  : "border-sky-500/50 text-sky-300";

// ---- talking to the daemon half ----
const unsub = [
  api.on("log", (d) => {
    const m = d as { repo: string; skip: number; commits: Commit[]; hasMore: boolean; remoteUrls: string[] };
    if (m.repo !== repoId.value) return;
    loading.value = false;
    error.value = "";
    remoteUrls.value = m.remoteUrls;
    if (m.skip === 0) {
      // keep what was paged in beyond the first page if the top did not change
      const same = commits.value.length >= m.commits.length && commits.value.slice(0, m.commits.length).every((c, i) => c.hash === m.commits[i]!.hash && c.refs.map((r) => r.name).join() === m.commits[i]!.refs.map((r) => r.name).join());
      if (!same) commits.value = m.commits;
      hasMore.value = same ? hasMore.value : m.hasMore;
      if (!selected.value && m.commits[0]) select(m.commits[0].hash);
    } else {
      commits.value = [...commits.value.slice(0, m.skip), ...m.commits];
      hasMore.value = m.hasMore;
    }
  }),
  api.on("commit", (d) => {
    const m = d as { repo: string; hash: string; body: string; files: FileStat[] };
    if (m.repo !== repoId.value || m.hash !== selected.value) return;
    detail.value = { body: m.body, files: m.files };
  }),
  api.on("diff", async (d) => {
    const m = d as { repo: string; hash: string; path: string | null; text: string; truncated: boolean };
    if (m.repo !== repoId.value || m.hash !== selected.value || m.path !== activeFile.value) return;
    const files = parseDiff(m.text);
    diffFiles.value = files;
    diffTruncated.value = m.truncated;
    // syntax colours arrive after the plain diff, for the first files only
    for (const f of files.slice(0, 12)) {
      if (f.lines.length > 3000) continue;
      const toks = await highlightDiffFile(f);
      if (selected.value === m.hash) diffTokens[`${m.hash}:${f.path}`] = toks;
    }
  }),
  api.on("files", (d) => {
    const m = d as { repo: string; hash: string; files: string[] };
    if (m.repo === repoId.value && m.hash === selected.value) allFiles.value = m.files;
  }),
  api.on("blame", async (d) => {
    const m = d as { repo: string; hash: string; path: string; lines: BlameLine[]; truncated: boolean };
    if (m.repo !== repoId.value || m.hash !== selected.value || m.path !== activeFile.value || mode.value !== "blame") return;
    blameLoading.value = false;
    blame.value = m.lines;
    blameTruncated.value = m.truncated;
    blameTokens.value = [];
    const lang = resolveLang(m.path);
    const toks = lang && m.lines.length < 4000 ? await tokenize(m.lines.map((l) => l.text).join("\n"), lang) : null;
    if (toks && selected.value === m.hash && activeFile.value === m.path) blameTokens.value = toks;
  }),
];
// errors of the daemon come as a toast; stop the spinners when one arrives
let loadingTimer: ReturnType<typeof setTimeout> | undefined;
const reload = () => { loading.value = true; clearTimeout(loadingTimer); loadingTimer = setTimeout(() => (loading.value = false), 8000); api.send("log", { repo: repoId.value, limit: Math.max(PAGE, Math.min(commits.value.length, 1000)), skip: 0 }); };
const more = () => api.send("log", { repo: repoId.value, limit: PAGE, skip: commits.value.length });

function select(hash: string) {
  selected.value = hash;
  detail.value = null;
  diffFiles.value = [];
  blame.value = [];
  allFiles.value = [];
  activeFile.value = null;
  mode.value = "diff";
  api.send("commit", { repo: repoId.value, hash });
  api.send("diff", { repo: repoId.value, hash, path: undefined });
}
function pickFile(path: string | null) {
  activeFile.value = path;
  if (mode.value === "diff") {
    diffFiles.value = [];
    api.send("diff", { repo: repoId.value, hash: selected.value, path: path ?? undefined });
  } else if (path) loadBlame(path);
}
function loadBlame(path: string) {
  blameLoading.value = true;
  blame.value = [];
  api.send("blame", { repo: repoId.value, hash: selected.value, path });
}
function setMode(m: "diff" | "blame") {
  mode.value = m;
  if (m === "blame") {
    if (!allFiles.value.length) api.send("files", { repo: repoId.value, hash: selected.value });
    const file = activeFile.value ?? detail.value?.files[0]?.path ?? null;
    if (file) { activeFile.value = file; loadBlame(file); }
  } else pickFile(activeFile.value);
}
const copy = (text: string) => navigator.clipboard?.writeText(text).then(() => api.toast.success(t("gitPanel.hashCopied")));

watch(() => api.setting<number>("git.pollSeconds"), () => { if (timer) start(); });
watch(repoId, () => { commits.value = []; selected.value = ""; detail.value = null; hasMore.value = false; if (repoId.value) reload(); });

// ---- polling while the tab is visible, to follow what the agents commit ----
let timer: ReturnType<typeof setInterval> | undefined;
const tick = () => { if (!document.hidden && repoId.value) api.send("log", { repo: repoId.value, limit: Math.max(PAGE, Math.min(commits.value.length, 1000)), skip: 0 }); };
function start() { stop(); if (repoId.value) reload(); timer = setInterval(tick, Math.max(2, api.setting<number>("git.pollSeconds") ?? 4) * 1000); }
function stop() { if (timer) clearInterval(timer); timer = undefined; }
onMounted(start);
onActivated(start);
onDeactivated(stop);
onBeforeUnmount(() => { stop(); unsub.forEach((u) => u()); });

const SIGN: Record<string, string> = { add: "+", del: "−", ctx: " ", hunk: "", meta: "" };
// A band colour per blamed commit, so runs of lines from one commit read as a block.
const blameHue = (hash: string) => { let n = 0; for (const c of hash.slice(0, 6)) n = n * 31 + c.charCodeAt(0); return n % 360; };
const blameStart = (i: number) => i === 0 || blame.value[i]!.hash !== blame.value[i - 1]!.hash;
</script>

<template>
  <div class="flex h-full min-h-0 flex-col text-sm">
    <!-- repository, remote, refresh -->
    <div class="flex flex-wrap items-center gap-2 border-b px-3 py-2">
      <GitBranch class="size-4 text-muted-foreground" />
      <select v-model="repoId" class="h-7 rounded-md border bg-background px-2 text-xs" :disabled="!repos.length">
        <option v-for="r in repos" :key="r.id" :value="r.id">{{ r.name }}</option>
      </select>
      <span v-for="u in remoteUrls" :key="u" class="max-w-[28rem] truncate font-mono text-[0.6875rem] text-muted-foreground" :title="u">{{ u }}</span>
      <span v-if="repoId && !remoteUrls.length && !loading" class="text-[0.6875rem] text-muted-foreground">{{ t("gitPanel.noRemote") }}</span>
      <span class="ml-auto text-[0.6875rem] text-muted-foreground">{{ t("gitPanel.commitCount", { count: commits.length, plus: hasMore ? "+" : "" }, commits.length) }} · {{ t("gitPanel.autoUpdated") }}</span>
      <Button size="sm" variant="ghost" :title="t('gitPanel.refresh')" class="h-7 px-2" @click="reload"><RefreshCw :class="cn('size-3.5', loading && 'animate-spin')" /></Button>
    </div>

    <div v-if="!repos.length" class="p-4 text-xs text-muted-foreground">{{ t("gitPanel.noRepo") }}</div>
    <div v-else-if="error" class="p-4 text-xs text-red-400">{{ error }}</div>

    <template v-else>
      <!-- graph -->
      <div class="min-h-24 flex-[2] overflow-auto border-b" style="min-height: 7rem">
        <div v-if="!commits.length && !loading" class="p-4 text-xs text-muted-foreground">{{ t("gitPanel.noCommit") }}</div>
        <ul>
          <li
            v-for="(c, i) in commits"
            :key="c.hash"
            :class="cn('flex cursor-pointer items-center gap-2 pr-3 hover:bg-muted/50', c.hash === selected && 'bg-primary/15')"
            :style="{ height: ROW + 'px' }"
            @click="select(c.hash)"
          >
            <svg :width="graphWidth" :height="ROW" class="shrink-0" :viewBox="`0 0 ${graphWidth} ${ROW}`">
              <line v-for="(s, k) in graph.rows[i]!.segments" :key="k" :x1="x(s.x1)" :y1="s.y1 * ROW" :x2="x(s.x2)" :y2="s.y2 * ROW" :stroke="color(s.lane)" stroke-width="2" stroke-linecap="round" />
              <circle :cx="x(graph.rows[i]!.col)" :cy="ROW / 2" r="4" :fill="c.parents.length > 1 ? 'var(--background, #0a0a0a)' : color(graph.rows[i]!.col)" :stroke="color(graph.rows[i]!.col)" stroke-width="2" />
            </svg>
            <span class="flex min-w-0 shrink gap-1 overflow-hidden"><span v-for="r in c.refs" :key="r.name" :class="cn('shrink-0 rounded border px-1.5 text-[0.625rem] leading-4', refClass(r))">{{ r.name }}</span></span>
            <span class="min-w-0 truncate">{{ c.subject }}</span>
            <span class="ml-auto max-w-32 shrink-0 truncate pl-3 text-xs text-muted-foreground">{{ c.author }}</span>
            <span class="w-14 shrink-0 text-right text-xs text-muted-foreground" :title="full(c.time)">{{ ago(c.time) }}</span>
            <span class="w-14 shrink-0 font-mono text-xs text-muted-foreground">{{ short(c.hash) }}</span>
          </li>
        </ul>
        <div v-if="hasMore" class="p-2 text-center"><Button size="sm" variant="ghost" @click="more">{{ t("gitPanel.loadMore") }}</Button></div>
      </div>

      <!-- selected commit -->
      <div class="flex min-h-0 flex-[3] flex-col">
        <div v-if="!selected" class="p-4 text-xs text-muted-foreground">{{ t("gitPanel.pickCommit") }}</div>
        <template v-else>
          <div class="border-b px-3 py-2">
            <div class="flex items-start gap-2">
              <GitCommitHorizontal class="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              <div class="min-w-0 flex-1">
                <div class="whitespace-pre-wrap break-words font-medium">{{ detail?.body.split("\n")[0] ?? current?.subject }}</div>
                <div v-if="detail && detail.body.includes('\n')" class="mt-1 max-h-32 overflow-y-auto whitespace-pre-wrap break-words text-xs text-muted-foreground">{{ detail.body.split("\n").slice(1).join("\n").trim() }}</div>
                <div class="mt-1 flex flex-wrap items-center gap-x-3 text-[0.6875rem] text-muted-foreground">
                  <button class="inline-flex items-center gap-1 font-mono hover:text-foreground" :title="t('gitPanel.copyHash')" @click="copy(selected)"><Copy class="size-3" />{{ short(selected) }}</button>
                  <span v-if="current">{{ current.author }} &lt;{{ current.email }}&gt; · {{ full(current.time) }}</span>
                  <span v-if="current?.parents.length">{{ t("gitPanel.parents", current.parents.length) }} :
                    <button v-for="p in current.parents" :key="p" class="mr-1 font-mono hover:text-foreground" @click="select(p)">{{ short(p) }}</button>
                  </span>
                </div>
              </div>
            </div>
            <div class="mt-2 flex flex-wrap items-center gap-1">
              <Button size="sm" :variant="mode === 'diff' ? 'secondary' : 'ghost'" class="h-7" @click="setMode('diff')">Diff</Button>
              <Button size="sm" :variant="mode === 'blame' ? 'secondary' : 'ghost'" class="h-7" @click="setMode('blame')">Blame</Button>
              <select v-if="mode === 'blame'" :value="activeFile ?? ''" class="h-7 min-w-0 max-w-[24rem] flex-1 rounded-md border bg-background px-2 font-mono text-xs" @change="pickFile(($event.target as HTMLSelectElement).value)">
                <optgroup :label="t('gitPanel.changedByCommit')"><option v-for="f in detail?.files ?? []" :key="f.path" :value="f.path">{{ f.path }}</option></optgroup>
                <optgroup v-if="allFiles.length" :label="t('gitPanel.allFiles')"><option v-for="f in allFiles" :key="'a' + f" :value="f">{{ f }}</option></optgroup>
              </select>
            </div>
          </div>

          <div class="flex min-h-0 flex-1">
            <!-- changed files -->
            <ul v-if="mode === 'diff'" class="max-h-full w-56 shrink-0 overflow-y-auto border-r text-xs">
              <li :class="cn('cursor-pointer px-2 py-1 hover:bg-muted/50', activeFile === null && 'bg-primary/15')" @click="pickFile(null)">{{ t("gitPanel.allFilesCount", { count: detail?.files.length ?? "…" }) }}</li>
              <li v-for="f in detail?.files ?? []" :key="f.path" :class="cn('flex cursor-pointer items-center gap-1 px-2 py-1 hover:bg-muted/50', activeFile === f.path && 'bg-primary/15')" :title="f.path" @click="pickFile(f.path)">
                <span class="min-w-0 flex-1 truncate font-mono">{{ f.path }}</span>
                <span v-if="f.adds !== null" class="text-emerald-400">+{{ f.adds }}</span>
                <span v-if="f.dels !== null" class="text-red-400">−{{ f.dels }}</span>
                <span v-if="f.adds === null" class="text-muted-foreground">{{ t("gitPanel.binary") }}</span>
              </li>
            </ul>

            <div class="min-w-0 flex-1 overflow-auto font-mono text-xs">
              <!-- diff -->
              <template v-if="mode === 'diff'">
                <div v-if="!diffFiles.length" class="p-3 text-muted-foreground">{{ detail && !detail.files.length ? t("gitPanel.noFileChange") : t("common.loading") }}</div>
                <div v-for="f in diffFiles" :key="f.path" class="mb-3 min-w-max">
                  <div class="sticky top-0 z-10 flex gap-2 border-b bg-muted px-3 py-1"><span class="font-semibold">{{ f.path }}</span><span class="text-emerald-400">+{{ f.adds }}</span><span class="text-red-400">−{{ f.dels }}</span></div>
                  <div
                    v-for="(l, i) in f.lines"
                    :key="i"
                    :class="cn('flex', l.type === 'add' && 'bg-emerald-500/10', l.type === 'del' && 'bg-red-500/10', l.type === 'hunk' && 'bg-sky-500/10 text-sky-300', l.type === 'meta' && 'text-muted-foreground')"
                  >
                    <span class="w-10 shrink-0 select-none px-1 text-right text-muted-foreground/60">{{ l.oldNo ?? "" }}</span>
                    <span class="w-10 shrink-0 select-none px-1 text-right text-muted-foreground/60">{{ l.newNo ?? "" }}</span>
                    <span class="w-4 shrink-0 select-none text-center">{{ SIGN[l.type] }}</span>
                    <span class="whitespace-pre pr-4"><HighlightedLine :tokens="diffTokens[`${selected}:${f.path}`]?.[i]" :text="l.text" /></span>
                  </div>
                </div>
                <div v-if="diffTruncated" class="p-3 text-amber-400">{{ t("gitPanel.diffTruncated") }}</div>
              </template>

              <!-- blame -->
              <template v-else>
                <div v-if="blameLoading" class="p-3 text-muted-foreground">{{ t("common.loading") }}</div>
                <div v-else-if="!blame.length" class="p-3 text-muted-foreground">{{ t("gitPanel.pickTextFile") }}</div>
                <div v-for="(l, i) in blame" :key="i" class="flex min-w-max" :style="{ background: `hsl(${blameHue(l.hash)} 40% 50% / 0.07)` }">
                  <button class="flex w-64 shrink-0 items-center gap-2 border-r px-2 text-left hover:bg-muted/60" :class="blameStart(i) ? 'border-t border-t-border/60' : ''" :title="`${l.summary}\n${l.author} · ${full(l.time)}`" @click="select(l.hash)">
                    <template v-if="blameStart(i)">
                      <span :class="l.hash === selected ? 'text-primary' : 'text-sky-300'">{{ short(l.hash) }}</span>
                      <span class="min-w-0 flex-1 truncate text-muted-foreground">{{ l.author }}</span>
                      <span class="shrink-0 text-muted-foreground">{{ ago(l.time) }}</span>
                    </template>
                    <template v-else><span class="truncate text-muted-foreground/50">│ {{ l.summary }}</span></template>
                  </button>
                  <span class="w-10 shrink-0 select-none px-1 text-right text-muted-foreground/60">{{ l.line }}</span>
                  <span class="whitespace-pre pl-2 pr-4"><HighlightedLine :tokens="blameTokens[i]" :text="l.text" /></span>
                </div>
                <div v-if="blameTruncated" class="p-3 text-amber-400">{{ t("gitPanel.fileTruncated") }}</div>
              </template>
            </div>
          </div>
        </template>
      </div>
    </template>
  </div>
</template>
