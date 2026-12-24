<script lang="ts">
/** What the person chose in a resume that failed: the form comes back with it, not with its own guess. By agent and session. */
const asked = new Map<string, { picked: string[]; carry: boolean }>();
</script>
<script setup lang="ts">
import type { FolderChange, FolderChanges, SessionEvent } from "@maalem/protocol";
import { ArrowDown, ArrowUp, ChevronRight, Download, Ellipsis, ExternalLink, FolderGit2, FoldVertical, LoaderCircle, MessagesSquare, Play, Plus, RefreshCw, Trash2, Undo2, UnfoldVertical } from "@lucide/vue";
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue";
import { useI18n } from "vue-i18n";
import { toast } from "vue-sonner";
import { Button } from "@/components/ui/button";
import { copyText, openMenuUnder } from "@/lib/contextmenu";
import { byOrder, folderOrder, moveFolder } from "@/lib/folders";
import { ago } from "@/lib/sessionmeta";
import { cn } from "@/lib/utils";
import { useMaalem } from "@/stores/maalem";
import AgentIcon from "./AgentIcon.vue";
import ConversationView from "./ConversationView.vue";
import FileDiffView from "./FileDiffView.vue";
import SideColumn from "./SideColumn.vue";

/**
 * A session an agent runs outside Maalem, followed live and read-only: its conversation, and what the folders of the workspace change.
 * Without `id`, only the folders.
 */
const props = defineProps<{ agent: string; id?: string; resume?: boolean }>();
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
const foldersRead = ref(false);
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
  foldersRead.value = true;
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
const chosenGroups = ref(new Map<string, boolean>()); // what the person opened or closed stays so, whatever becomes of the files
const groupOpen = (f: FolderChanges, key: string) => chosenGroups.value.get(`${f.id}:${key}`) ?? (key === "todo" || (key === "done" && !f.files.some((x) => x.pending && !x.onMain)));
const flip = (f: FolderChanges, key: string) => { chosenGroups.value = new Map(chosenGroups.value).set(`${f.id}:${key}`, !groupOpen(f, key)); };
const MANY = 200;
const shownFiles = (id: string, files: readonly FolderChange[]) => (expanded.value.has(id) ? files : files.slice(0, MANY));
const expanded = ref(new Set<string>());
const nameOf = (p: string) => p.split("/").pop()!;
// the end of the folder tells two files of the same name apart; the whole path is the tooltip
const dirOf = (p: string) => { const d = p.split("/").slice(0, -1); return d.length > 2 ? `…/${d.slice(-2).join("/")}` : d.join("/"); };

// ---- the form that makes a copy (below)
const importing = ref(false);
const picked = ref<string[]>([]);
const chose = ref(false); // the person ticked by hand: the folders, once read, no longer decide
const carry = ref(false);
const kept = computed(() => store.kept.find((k) => k.agent === props.agent && k.id === props.id));
const agentLabel = computed(() => store.agents.find((a) => a.id === props.agent)?.label ?? props.agent);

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
  if (open.value === o) [diff.value, content.value, foldersProblem.value] = [r.diff, r.content ?? "", r.error ?? ""]; // "": too large or not text, the rest cannot be unfolded
}
function show(folder: string, file: FolderChange) {
  open.value = { folder, file };
  diff.value = content.value = undefined;
  all.value = false;
  void readDiff();
}
const isOpen = (folder: string, p: string) => open.value?.folder === folder && open.value.file.path === p;

watch([() => props.agent, () => props.id, () => store.workspace?.id], () => {
  life++;
  cursor = undefined;
  chose.value = foldersRead.value = false;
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
/** The Maalem session that already goes on with it. */
const here = computed(() => listed.value?.maalemSession);
const mine = computed(() => folders.value.filter((f) => store.wsRepos.some((r) => r.id === f.id))); // the ones it works in
const listed = computed(() => kept.value ?? store.recentExternal.find((x) => x.agent === props.agent && x.id === props.id) ?? store.externalSessions[props.agent]?.sessions.find((x) => x.id === props.id));
/** Its repository, when the workspace does not have it yet. */
const missing = computed(() => {
  const k = listed.value;
  const repo = k?.repoId && !store.wsRepos.some((r) => r.id === k.repoId) ? store.repos.find((r) => r.id === k.repoId) : undefined;
  return repo ? { name: repo.name, add: { repoId: repo.id } } : k?.root ? { name: k.root.split("/").pop()!, add: { path: k.root } } : undefined;
});
const addMissing = () => missing.value && store.workspace && store.addWorkspaceRepo(store.workspace.id, missing.value.add);
const pendingOf = (f: FolderChanges) => f.files.filter((x) => x.pending).length;
const toCarry = computed(() => mine.value.filter((f) => picked.value.includes(f.id)).reduce((n, f) => n + pendingOf(f), 0));
/** Its own worktree: what is not committed there is its work. In the main folder it may be another session's. */
const own = computed(() => mine.value.length > 0 && mine.value.every((f) => f.worktree));
watch([mine, listed, () => store.wsRepos.length], () => {
  if (chose.value) return;
  const before = asked.get(`${props.agent}/${props.id}`);
  if (before) return void ([picked.value, carry.value, chose.value] = [before.picked, before.carry, true]);
  const known = store.wsRepos.filter((r) => r.id === listed.value?.repoId).map((r) => r.id);
  picked.value = mine.value.length ? mine.value.map((f) => f.id) : known.length || store.wsRepos.length > 1 ? known : store.wsRepos.map((r) => r.id);
  carry.value = own.value;
}, { immediate: true });
watch(() => [props.agent, props.id, props.resume], () => (importing.value = !!props.id && !!props.resume), { immediate: true });
// asked for again from the list, on the session already shown
watch(() => store.view, (v) => { if (v.kind === "external" && v.resume && v.id === props.id && v.agent === props.agent) importing.value = true; });
async function doImport() {
  if (!props.id || !picked.value.length) return;
  const [agent, id] = [props.agent, props.id];
  asked.set(`${agent}/${id}`, { picked: picked.value, carry: carry.value });
  const started = store.createSession({ repoIds: picked.value, agent, adopt: id, carry: carry.value && toCarry.value > 0 });
  const waiting = store.view;
  if (await started) asked.delete(`${agent}/${id}`);
  else if (store.view === waiting) store.showExternal(agent, id, true); // the error is shown apart; not when the person went elsewhere meanwhile
}
const recover = () => props.id && store.recover(props.agent, [{ id: props.id, workspaceId: store.workspace?.id }]).then((r) => { const e = r.error ?? r.failed[0]?.error; if (e) toast.error(e); });
function more(e: MouseEvent) {
  const k = kept.value;
  openMenuUnder(e, [
    !!here.value && { label: t("recover.resumeAgain"), icon: Play, action: () => (importing.value = true) },
    !k && !!props.id && { label: t("recover.keepCopy"), icon: Download, action: () => void recover() },
    !!k && { label: t("recover.giveBack", { agent: agentLabel.value }), icon: Undo2, action: () => void giveBack(k.agent, k.id) },
    !!k && { label: t("recover.forget"), icon: Trash2, danger: true, action: () => { if (confirm(t("recover.confirmForget", { title: k.title }))) { store.forgetKept(k.agent, [k.id]); store.view = { kind: "session" }; } } },
  ]);
}
async function giveBack(agent: string, id: string) {
  const r = await store.restoreKept(agent, id);
  const e = r.error ?? r.failed[0]?.error;
  if (e) return void toast.error(e);
  if (!r.command) toast.success(t("recover.isBack", { agent: agentLabel.value }));
  else await copyText(r.command, t("recover.givenBack"));
}
</script>

<template>
  <div class="flex h-full min-h-0 flex-col">
    <header class="window-bar flex shrink-0 items-center gap-2 border-b px-4 py-2">
      <AgentIcon v-if="id" :agent="agent" class="size-4 shrink-0" />
      <FolderGit2 v-else class="size-4 shrink-0" />
      <div class="min-w-0 flex-1">
        <h2 class="truncate text-sm font-semibold">{{ id ? (info?.title ?? listed?.title ?? "…") : t("folders.title", { name: store.workspace?.name ?? "" }) }}</h2>
        <p class="truncate text-xs text-muted-foreground">
          <template v-if="id && info">
            <span :class="cn('mr-1.5 inline-block size-1.5 rounded-full align-middle', live ? 'bg-emerald-400' : 'bg-muted-foreground/50')" />{{ live ? t("folders.live") : (ago(info.updatedAt) || t("sessionPicker.justNow")) }} · {{ kept ? t("recover.recovered") : t("recover.readOnly", { agent: agentLabel }) }}
          </template>
        </p>
      </div>
      <Button v-if="here" size="sm" variant="outline" class="h-8 shrink-0" @click="store.select(here)"><ExternalLink class="size-3.5" /> {{ t("recover.openHere") }}</Button>
      <Button v-else-if="id" size="sm" variant="outline" class="h-8 shrink-0" :aria-expanded="importing" @click="importing = !importing"><Play class="size-3.5" /> {{ t("recover.resume") }}</Button>
      <Button v-if="id" size="sm" variant="ghost" class="size-8 shrink-0 p-0" :title="t('common.more')" :aria-label="t('common.more')" aria-haspopup="menu" @click="more"><Ellipsis class="size-4" /></Button>
    </header>
    <form v-if="importing" class="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b bg-muted/30 px-4 py-2 text-sm" @submit.prevent="doImport">
      <span>{{ t("folders.withFolders") }}</span>
      <label v-for="r in store.wsRepos" :key="r.id" class="flex items-center gap-1.5"><input v-model="picked" type="checkbox" class="accent-primary" :value="r.id" @change="chose = true" /> {{ r.name }}</label>
      <Button v-if="missing" type="button" size="sm" variant="outline" class="h-7" @click="addMissing"><Plus class="size-3.5" /> {{ t("recover.addRepo", { name: missing.name }) }}</Button>
      <label v-if="toCarry" class="flex w-full items-center gap-1.5"><input v-model="carry" type="checkbox" class="accent-primary" @change="chose = true" /> {{ t("recover.carry", { count: toCarry }, toCarry) }} <span v-if="!own" class="text-xs text-muted-foreground">{{ t("recover.carryShared") }}</span></label>
      <p v-if="live" class="w-full text-xs text-amber-300">{{ t("folders.liveNote") }}</p>
      <div class="flex w-full items-center gap-3"><Button type="submit" size="sm" class="h-7" :disabled="!picked.length || !foldersRead || !!store.creating"><LoaderCircle v-if="!foldersRead" class="size-3.5 animate-spin motion-reduce:animate-none" /> {{ t("recover.resumeGo") }}</Button><span class="text-xs text-muted-foreground">{{ t("recover.resumeNote") }}</span></div>
    </form>
    <p v-if="problem || foldersProblem" role="alert" class="shrink-0 border-b bg-red-500/10 px-4 py-2 text-sm text-red-300">{{ problem || foldersProblem }}</p>

    <SideColumn name="external" :width="288">
      <template #side><aside class="flex min-h-0 flex-col overflow-y-auto max-md:max-h-[45%] max-md:shrink-0 max-md:border-b md:flex-1" :aria-label="t('folders.changes')">
        <button v-if="id" type="button" :class="cn('flex shrink-0 items-center gap-2 border-b px-3 py-2 text-left text-sm hover:bg-accent/50', !open && 'bg-accent hover:bg-accent font-medium')" :aria-pressed="!open" @click="open = null"><MessagesSquare class="size-4" /> {{ t("folders.conversation") }}</button>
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
                <button v-for="x in shownFiles(`${f.id}:${g.key}`, g.files)" :key="x.path" type="button" :class="cn('flex w-full items-baseline gap-2 py-1 pl-9 pr-3 text-left text-[0.8125rem] hover:bg-accent/50', isOpen(f.id, x.path) && 'bg-accent hover:bg-accent')" :title="x.path" @click="show(f.id, x)">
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
      </aside></template>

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
    </SideColumn>
  </div>
</template>
