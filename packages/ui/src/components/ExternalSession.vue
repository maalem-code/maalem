<script setup lang="ts">
import type { FolderChange, FolderChanges, SessionEvent } from "@maalem/protocol";
import { ArrowDown, ArrowUp, ChevronRight, Download, FolderGit2, FoldVertical, MessagesSquare, RefreshCw, UnfoldVertical } from "@lucide/vue";
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue";
import { useI18n } from "vue-i18n";
import { Button } from "@/components/ui/button";
import { byOrder, folderOrder, moveFolder } from "@/lib/folders";
import { ago } from "@/lib/sessionmeta";
import { cn } from "@/lib/utils";
import { useMaalem } from "@/stores/maalem";
import AgentIcon from "./AgentIcon.vue";
import ConversationView from "./ConversationView.vue";
import FileDiffView from "./FileDiffView.vue";

/**
 * A session an agent runs outside Maalem, followed live and read-only: its conversation, and what the folders of the workspace change.
 * Without `id`, only the folders.
 */
const props = defineProps<{ agent: string; id?: string }>();
const { t } = useI18n();
const store = useMaalem();

// ---- the conversation: the whole of it once, then what is added
const events = shallowRef<SessionEvent[]>([]);
const info = ref<{ title?: string; cwd?: string; branch?: string; updatedAt: number }>();
const earlier = ref(0);
const problem = ref("");
let cursor: string | undefined;
let life = 0; // changes with the session shown: a late answer for the previous one is dropped
const now = ref(Date.now());
const live = computed(() => !!info.value && now.value - info.value.updatedAt < 90_000);
// one read at a time: two answers from the same cursor would add the same messages twice
let reading: Promise<void> = Promise.resolve();
const readOn = (all = false) => (reading = reading.then(() => readNext(all)));
async function readNext(all: boolean) {
  if (!props.id) return;
  const mine = life;
  const r = await store.openExternal(props.agent, props.id, all ? undefined : cursor, all);
  if (mine !== life) return;
  now.value = Date.now();
  problem.value = r.error ?? "";
  if (!r.view) return;
  cursor = r.view.cursor;
  const v = r.view;
  info.value = { title: v.title, cwd: v.cwd, branch: v.branch, updatedAt: v.updatedAt };
  if (v.reset) [events.value, earlier.value] = [v.events, v.earlier];
  else if (v.events.length) events.value = [...events.value, ...v.events];
}

// ---- the folders
const folders = shallowRef<FolderChanges[]>([]);
const foldersProblem = ref("");
const loadingFolders = computed(() => loading.value >= 0);
const loading = ref(-1); // the life whose folders are being read
async function readFolders() {
  const ws = store.workspace?.id;
  if (!ws) return;
  if (loading.value === life) return; // the last one is still going
  const mine = life;
  loading.value = mine;
  const r = await store.folderChanges(ws, props.agent, props.id);
  if (mine !== life) return;
  loading.value = -1;
  foldersProblem.value = r.error ?? "";
  if (r.error) return;
  folders.value = r.folders;
  if (open.value) void readDiff();
}
const ordered = computed(() => byOrder(folders.value, folderOrder(store.workspace?.id ?? "").value));
const move = (id: string, by: number) => moveFolder(store.workspace?.id ?? "", ordered.value.map((f) => f.id), id, by);
const folded = ref(new Set<string>());
const toggle = (id: string) => { const s = new Set(folded.value); if (!s.delete(id)) s.add(id); folded.value = s; };
const realOf = (f: FolderChanges) => f.total - f.files.filter((x) => x.onMain).length;
const total = computed(() => folders.value.reduce((n, f) => n + realOf(f), 0));
/** What is still to commit, what the branch already holds, and what is not a change at all: the checkout is only late. */
const groupsOf = (f: FolderChanges) => ([
  { key: "todo", files: f.files.filter((x) => x.pending && !x.onMain) },
  { key: "done", files: f.files.filter((x) => !x.pending) },
  { key: "late", files: f.files.filter((x) => x.onMain) },
] as const).filter((g) => g.files.length);
// open from the start: what is to commit, or what the branch holds when nothing is; never what is only late
const flipped = ref(new Set<string>());
const groupOpen = (f: FolderChanges, key: string) => (key === "todo" || (key === "done" && !f.files.some((x) => x.pending && !x.onMain))) !== flipped.value.has(`${f.id}:${key}`);
const flip = (f: FolderChanges, key: string) => { const s = new Set(flipped.value); const k = `${f.id}:${key}`; if (!s.delete(k)) s.add(k); flipped.value = s; };
const MANY = 200;
const shownFiles = (id: string, files: readonly FolderChange[]) => (expanded.value.has(id) ? files : files.slice(0, MANY));
const expanded = ref(new Set<string>());
const nameOf = (p: string) => p.split("/").pop()!;
// the end of the folder tells two files of the same name apart; the whole path is the tooltip
const dirOf = (p: string) => { const d = p.split("/").slice(0, -1); return d.length > 2 ? `…/${d.slice(-2).join("/")}` : d.join("/"); };

// ---- the form that makes a copy (below)
const importing = ref(false);
const picked = ref<string[]>([]);

// ---- one file on the right, or the conversation
const open = ref<{ folder: string; file: FolderChange } | null>(null);
const diff = ref<string>();
const content = ref<string>();
const all = ref(false);
async function readDiff() {
  const o = open.value;
  const ws = store.workspace?.id;
  if (!o || !ws) return;
  const r = await store.folderDiff(ws, props.agent, props.id, o.folder, o.file.path);
  if (open.value === o) [diff.value, content.value, foldersProblem.value] = [r.diff, r.content, r.error ?? ""];
}
function show(folder: string, file: FolderChange) {
  open.value = { folder, file };
  diff.value = content.value = undefined;
  all.value = false;
  void readDiff();
}
const isOpen = (folder: string, p: string) => open.value?.folder === folder && open.value.file.path === p;

watch(() => [props.agent, props.id, store.workspace?.id], () => {
  life++;
  cursor = undefined;
  importing.value = false;
  problem.value = foldersProblem.value = "";
  [events.value, folders.value, info.value, open.value, earlier.value] = [[], [], undefined, null, 0];
  void readOn();
  void readFolders();
}, { immediate: true });

// follow while the page is looked at: the conversation often, the folders less (git reads every file)
let ticks = 0;
let busy = false;
async function tick() {
  if (document.hidden || busy || !store.connected) return;
  busy = true;
  try {
    await readOn();
    if (++ticks % 5 === 0) void readFolders(); // may take long in a large repository: the conversation does not wait for it
  } finally {
    busy = false;
  }
}
let timer: ReturnType<typeof setInterval>;
onMounted(() => (timer = setInterval(tick, 3000)));
onBeforeUnmount(() => { clearInterval(timer); life++; });

// a copy of the session, continued here: the folders ticked are the ones it gets
function startImport() {
  const mine = folders.value.map((f) => f.id).filter((x) => store.wsRepos.some((r) => r.id === x)); // the ones it works in
  picked.value = mine.length ? mine : store.wsRepos.map((r) => r.id);
  importing.value = !importing.value;
}
function doImport() {
  if (!props.id || !picked.value.length) return;
  importing.value = false;
  void store.createSession({ repoIds: picked.value, agent: props.agent, adopt: props.id });
}
</script>

<template>
  <div class="flex h-full min-h-0 flex-col">
    <header class="flex shrink-0 items-center gap-2 border-b px-4 py-2">
      <AgentIcon v-if="id" :agent="agent" class="size-4 shrink-0" />
      <FolderGit2 v-else class="size-4 shrink-0" />
      <div class="min-w-0 flex-1">
        <h2 class="truncate text-sm font-semibold">{{ id ? (info?.title ?? "…") : t("folders.title", { name: store.workspace?.name ?? "" }) }}</h2>
        <p class="truncate text-xs text-muted-foreground">
          <template v-if="id && info">
            <span :class="cn('mr-1.5 inline-block size-1.5 rounded-full align-middle', live ? 'bg-emerald-400' : 'bg-muted-foreground/50')" />{{ live ? t("folders.live") : t("folders.lastWrite", { when: ago(info.updatedAt) }) }} · {{ t("folders.outside") }}
          </template>
        </p>
      </div>
      <Button v-if="id" size="sm" variant="outline" class="h-8 shrink-0" :aria-expanded="importing" @click="startImport"><Download class="size-3.5" /> {{ t("folders.continueHere") }}</Button>
    </header>
    <form v-if="importing" class="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b bg-muted/30 px-4 py-2 text-sm" @submit.prevent="doImport">
      <span>{{ t("folders.withFolders") }}</span>
      <label v-for="r in store.wsRepos" :key="r.id" class="flex items-center gap-1.5"><input v-model="picked" type="checkbox" class="accent-primary" :value="r.id" /> {{ r.name }}</label>
      <Button type="submit" size="sm" class="h-7" :disabled="!picked.length || !!store.creating">{{ t("folders.makeCopy") }}</Button>
      <p v-if="live" class="w-full text-xs text-amber-300">{{ t("folders.liveNote") }}</p>
      <p class="w-full text-xs text-muted-foreground">{{ t("folders.copyNote") }}</p>
    </form>
    <p v-if="problem || foldersProblem" role="alert" class="shrink-0 border-b bg-red-500/10 px-4 py-2 text-sm text-red-300">{{ problem || foldersProblem }}</p>

    <div class="flex min-h-0 flex-1 max-md:flex-col">
      <aside class="flex w-72 shrink-0 flex-col overflow-y-auto border-r max-md:max-h-[45%] max-md:w-full max-md:border-b max-md:border-r-0" :aria-label="t('folders.changes')">
        <button v-if="id" type="button" :class="cn('flex shrink-0 items-center gap-2 border-b px-3 py-2 text-left text-sm hover:bg-accent/50', !open && 'bg-accent font-medium')" :aria-pressed="!open" @click="open = null"><MessagesSquare class="size-4" /> {{ t("folders.conversation") }}</button>
        <div class="flex shrink-0 items-center gap-2 px-3 pb-1 pt-3 text-sm font-medium" :title="t('folders.shared')">{{ t("folders.changes") }} <span v-if="folders.length" class="text-xs font-normal tabular-nums text-muted-foreground">{{ total }}</span><RefreshCw v-if="loadingFolders && !folders.length" class="size-3.5 animate-spin text-muted-foreground" /></div>
        <section v-for="(f, i) in ordered" :key="f.id" class="border-b last:border-b-0" :aria-label="f.name">
          <div class="group flex items-center gap-1 px-2 py-1.5 hover:bg-accent/40">
            <button type="button" class="flex min-w-0 flex-1 items-center gap-1.5 text-left" :aria-expanded="!folded.has(f.id)" :title="f.dir" @click="toggle(f.id)">
              <ChevronRight :class="cn('size-3.5 shrink-0 transition-transform', !folded.has(f.id) && 'rotate-90')" />
              <span class="min-w-0 flex-1">
                <span class="flex items-center gap-1.5 text-sm"><span class="truncate font-medium">{{ f.name }}</span><span v-if="!f.error" :class="cn('shrink-0 rounded border px-1 text-[0.6875rem]', f.worktree ? 'text-foreground' : 'text-muted-foreground')" :title="f.worktree ? t('explorer.worktreeTitle') : t('folders.mainFolderTitle')">{{ f.worktree ? t("explorer.worktree", 1) : t("folders.mainFolder") }}</span></span>
                <span class="block truncate text-xs text-muted-foreground">{{ f.error ? f.error : [f.branch, f.behind ? t("folders.behind", { count: f.behind }, f.behind) : ""].filter(Boolean).join(" · ") }}</span>
              </span>
              <span class="shrink-0 text-xs tabular-nums text-muted-foreground">{{ realOf(f) }}</span>
            </button>
            <template v-if="ordered.length > 1">
              <button type="button" class="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-25" :disabled="i === 0" :title="t('folders.up')" :aria-label="t('folders.upNamed', { name: f.name })" @click="move(f.id, -1)"><ArrowUp class="size-3.5" /></button>
              <button type="button" class="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-25" :disabled="i === ordered.length - 1" :title="t('folders.down')" :aria-label="t('folders.downNamed', { name: f.name })" @click="move(f.id, 1)"><ArrowDown class="size-3.5" /></button>
            </template>
          </div>
          <template v-if="!folded.has(f.id)">
            <p v-if="!f.files.length && !f.error" class="px-8 pb-2 text-xs text-muted-foreground">{{ t("folders.none") }}</p>
            <div v-for="g in groupsOf(f)" :key="g.key">
              <button type="button" class="flex w-full items-start gap-1.5 py-1 pl-5 pr-3 text-left text-xs text-muted-foreground hover:text-foreground" :aria-expanded="groupOpen(f, g.key)" @click="flip(f, g.key)"><ChevronRight :class="cn('mt-0.5 size-3 shrink-0 transition-transform', groupOpen(f, g.key) && 'rotate-90')" /> {{ t(`folders.${g.key}`) }} <span class="tabular-nums">{{ g.files.length }}</span></button>
              <template v-if="groupOpen(f, g.key)">
                <button v-for="x in shownFiles(`${f.id}:${g.key}`, g.files)" :key="x.path" type="button" :class="cn('flex w-full items-baseline gap-2 py-1 pl-9 pr-3 text-left text-[0.8125rem] hover:bg-accent/50', isOpen(f.id, x.path) && 'bg-accent')" :title="x.path" @click="show(f.id, x)">
                  <span :class="cn('w-3 shrink-0 font-mono text-xs', x.status === 'A' ? 'text-emerald-400' : x.status === 'D' ? 'text-red-400' : 'text-amber-300')">{{ x.status }}</span>
                  <span class="min-w-0 flex-1 truncate">{{ nameOf(x.path) }} <span class="text-xs text-muted-foreground">{{ dirOf(x.path) }}</span></span>
                  <span v-if="x.adds !== undefined" class="shrink-0 text-[0.6875rem] tabular-nums text-muted-foreground">+{{ x.adds }} −{{ x.dels }}</span>
                </button>
                <button v-if="g.files.length > MANY && !expanded.has(`${f.id}:${g.key}`)" type="button" class="px-9 py-1.5 text-xs text-muted-foreground underline" @click="expanded = new Set([...expanded, `${f.id}:${g.key}`])">{{ t("folders.showAll", { count: g.files.length }) }}</button>
              </template>
            </div>
          </template>
        </section>
        <p v-if="id && !loadingFolders && !folders.length" class="px-3 text-xs text-muted-foreground">{{ t("folders.noFolder") }}</p>
      </aside>

      <section class="flex min-h-0 min-w-0 flex-1 flex-col">
        <template v-if="open">
          <div class="flex h-8 shrink-0 items-center gap-2 border-b px-4 text-xs"><span class="truncate font-mono">{{ folders.find((f) => f.id === open!.folder)?.name }}/{{ open.file.path }}</span><button v-if="open.file.status === 'M'" type="button" class="ml-auto grid size-6 shrink-0 place-items-center rounded text-muted-foreground hover:bg-accent hover:text-foreground" :title="all ? t('diffLines.onlyChanges') : t('diffLines.wholeFile')" :aria-label="all ? t('diffLines.onlyChanges') : t('diffLines.wholeFile')" @click="all = !all"><FoldVertical v-if="all" class="size-3.5" /><UnfoldVertical v-else class="size-3.5" /></button></div>
          <div class="min-h-0 flex-1 overflow-y-auto"><p v-if="diff === undefined" class="p-4 text-sm text-muted-foreground">…</p><FileDiffView v-else :key="`${open.folder}/${open.file.path}`" :diff="diff" :content="content" :all="all" /></div>
        </template>
        <p v-else-if="!id" class="grid h-full place-items-center p-6 text-sm text-muted-foreground">{{ t("folders.pickFile") }}</p>
        <template v-else>
          <button v-if="earlier" type="button" class="shrink-0 border-b px-4 py-1.5 text-xs text-muted-foreground underline" @click="readOn(true)">{{ t("folders.fromStart") }}</button>
          <ConversationView :key="id" class="min-h-0 flex-1" :events="events" :roots="info?.cwd ? [info.cwd] : []" :live="live" />
        </template>
      </section>
    </div>
  </div>
</template>
