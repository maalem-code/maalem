<script setup lang="ts">
import { ChevronsDownUp, ChevronRight, Copy, ExternalLink, FolderGit2, FolderMinus, GitBranch, Plus, RefreshCw, Sparkles } from "@lucide/vue";
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import ExplorerSearch from "./ExplorerSearch.vue";
import { copyText, openMenu } from "@/lib/contextmenu";
import { reposOpen } from "@/lib/layout";
import { fileIcon } from "@/lib/fileicon";
import { buildTree, flatten, type Row } from "@/lib/filetree";
import { cn } from "@/lib/utils";
import * as L from "@/lib/editorlayout";
import { useEditor } from "@/stores/editor";
import { useMaalem } from "@/stores/maalem";

/** The workspace's repositories as an explorer: chevrons, indent guides, coloured files, keyboard navigation. */
const { t } = useI18n();
const store = useMaalem();
const editor = useEditor();
// Two sources: the registered repositories' checkouts, or the worktree of the selected session (what the agent sees).
const mode = ref<"repos" | "session">(localStorage.getItem("maalem.explorer.mode") === "repos" ? "repos" : "session");
watch(mode, (m) => localStorage.setItem("maalem.explorer.mode", m));
const sessionDirs = ref(new Set<string>());
const sessionRows = computed(() => {
  const id = store.selectedId;
  if (!id) return [];
  return flatten(buildTree(store.files[id] ?? [], store.changedFiles[id] ?? {}), sessionDirs.value);
});
const sessionChanges = computed(() => Object.keys(store.changedFiles[store.selectedId ?? ""] ?? {}).length);
// the worktree listing is read when the mode or the session changes, and again while the agent changes files
watch([mode, () => store.selectedId, sessionChanges, () => store.diffs[store.selectedId ?? ""]], () => mode.value === "session" && store.selectedId && store.loadFiles(), { immediate: true });
watch(() => store.selectedId, () => (sessionDirs.value = new Set()));
function toggleSessionDir(path: string) {
  const s = new Set(sessionDirs.value);
  if (s.has(path)) s.delete(path);
  else s.add(path);
  sessionDirs.value = s;
}
function activateSession(row: Row) {
  sCursor.value = row.node.path;
  if (row.node.dir) toggleSessionDir(row.node.path);
  else if (store.selectedId) editor.openSessionFile(store.selectedId, row.node.path);
}
/** The row with the keyboard cursor in the session tree. */
const sCursor = ref("");
function setSessionDir(path: string, open: boolean) {
  const s = new Set(sessionDirs.value);
  if (open) s.add(path);
  else s.delete(path);
  sessionDirs.value = s;
}
function onSessionKey(e: KeyboardEvent) {
  const list = sessionRows.value;
  if (!list.length) return;
  let i = list.findIndex((r) => r.node.path === sCursor.value);
  const cur = list[i];
  const go = (n: number) => {
    i = Math.max(0, Math.min(list.length - 1, n));
    sCursor.value = list[i]!.node.path;
    document.getElementById(`srow-${sCursor.value}`)?.scrollIntoView({ block: "nearest" });
  };
  if (e.key === "ArrowDown") go(i + 1);
  else if (e.key === "ArrowUp") go(i < 0 ? 0 : i - 1);
  else if (e.key === "ArrowRight" && cur?.node.dir) {
    if (!cur.open) setSessionDir(cur.node.path, true);
    else go(i + 1);
  } else if (e.key === "ArrowLeft" && cur) {
    if (cur.node.dir && cur.open) setSessionDir(cur.node.path, false);
    else {
      const parent = [...list.slice(0, i)].reverse().find((r) => r.depth < cur.depth);
      if (parent) go(list.indexOf(parent));
    }
  } else if ((e.key === "Enter" || e.key === " ") && cur) activateSession(cur);
  else return;
  e.preventDefault();
}
function sessionMenu(e: MouseEvent, row: Row) {
  sCursor.value = row.node.path;
  const p = row.node.path;
  const cwd = store.selected?.cwd ?? "";
  openMenu(e, [
    row.node.dir
      ? { label: row.open ? t("explorer.fold") : t("explorer.unfold"), icon: ChevronRight, action: () => setSessionDir(p, !row.open) }
      : { label: t("explorer.open"), icon: ExternalLink, action: () => activateSession(row) },
    row.node.dir && { label: t("explorer.foldAll"), icon: ChevronsDownUp, action: () => (sessionDirs.value = new Set()) },
    { separator: true },
    cwd !== "" && { label: t("explorer.copyPath"), icon: Copy, action: () => copyText(`${cwd}/${p}`, t("explorer.pathCopied")), hint: t("explorer.pathHintAbsolute") },
    { label: t("explorer.copyRelativePath"), icon: Copy, action: () => copyText(p, t("explorer.pathCopied")) },
    { separator: true },
    { label: t("explorer.refresh"), icon: RefreshCw, action: () => store.loadFiles() },
  ]);
}
const isCurrentSession = (path: string) => {
  const g = L.findGroup(editor.state, editor.state.focused);
  const t = g?.tabs.find((x) => x.id === g.active);
  return store.view.kind === "session" && t?.kind === "file" && t.scope === "session" && t.owner === store.selectedId && t.path === path;
};
const searchRef = ref<InstanceType<typeof ExplorerSearch> | null>(null);
const searching = computed(() => !!searchRef.value?.active);
const openRepos = ref(new Set<string>());
const openDirs = ref<Record<string, Set<string>>>({});
/** The row with the keyboard cursor, as `repo\0path`. */
const cursor = ref("");

function toggleRepo(id: string) {
  const s = new Set(openRepos.value);
  if (s.has(id)) s.delete(id);
  else {
    s.add(id);
    if (!store.repoFiles[id]) store.refreshRepo(id); // the tree is read when first opened
  }
  openRepos.value = s;
}
const rowsOf = (id: string): Row[] => {
  const l = store.repoFiles[id];
  return l ? flatten(buildTree(l.files, l.changed), openDirs.value[id] ?? new Set()) : [];
};
const rows = computed(() => Object.fromEntries(store.wsRepos.map((r) => [r.id, rowsOf(r.id)])));
function setDir(id: string, path: string, open: boolean) {
  const s = new Set(openDirs.value[id] ?? []);
  if (open) s.add(path);
  else s.delete(path);
  openDirs.value = { ...openDirs.value, [id]: s };
}
function open(id: string, path: string) {
  editor.openRepoFile(id, path);
}
const key = (id: string, path: string) => `${id}\0${path}`;
function activate(id: string, row: Row) {
  cursor.value = key(id, row.node.path);
  if (row.node.dir) setDir(id, row.node.path, !row.open);
  else open(id, row.node.path);
}
/** Arrow keys like the editor's explorer: up/down move, right opens or enters a folder, left closes or goes to the parent, Enter opens. */
function onKey(e: KeyboardEvent, id: string) {
  const list = rows.value[id] ?? [];
  if (!list.length) return;
  let i = list.findIndex((r) => key(id, r.node.path) === cursor.value);
  const cur = list[i];
  const go = (n: number) => {
    i = Math.max(0, Math.min(list.length - 1, n));
    cursor.value = key(id, list[i]!.node.path);
    document.getElementById(`row-${cursor.value}`)?.scrollIntoView({ block: "nearest" });
  };
  if (e.key === "ArrowDown") go(i + 1);
  else if (e.key === "ArrowUp") go(i < 0 ? 0 : i - 1);
  else if (e.key === "ArrowRight" && cur?.node.dir) {
    if (!cur.open) setDir(id, cur.node.path, true);
    else go(i + 1);
  } else if (e.key === "ArrowLeft" && cur) {
    if (cur.node.dir && cur.open) setDir(id, cur.node.path, false);
    else {
      const parent = [...list.slice(0, i)].reverse().find((r) => r.depth < cur.depth);
      if (parent) go(list.indexOf(parent));
    }
  } else if ((e.key === "Enter" || e.key === " ") && cur) activate(id, cur);
  else return;
  e.preventDefault();
}
const repo = (id: string) => store.repos.find((r) => r.id === id);
const absolute = (id: string, p: string) => `${repo(id)?.path ?? ""}/${p}`;
function rowMenu(e: MouseEvent, id: string, row: Row) {
  cursor.value = key(id, row.node.path);
  const p = row.node.path;
  openMenu(e, [
    row.node.dir
      ? { label: row.open ? t("explorer.fold") : t("explorer.unfold"), icon: ChevronRight, action: () => setDir(id, p, !row.open) }
      : { label: t("explorer.open"), icon: ExternalLink, action: () => open(id, p) },
    row.node.dir && { label: t("explorer.foldAllInRepo"), icon: ChevronsDownUp, action: () => (openDirs.value = { ...openDirs.value, [id]: new Set() }) },
    { separator: true },
    { label: t("explorer.copyPath"), icon: Copy, action: () => copyText(absolute(id, p), t("explorer.pathCopied")), hint: t("explorer.pathHintAbsolute") },
    { label: t("explorer.copyRelativePath"), icon: Copy, action: () => copyText(p, t("explorer.pathCopied")) },
    { separator: true },
    { label: t("explorer.refreshRepo"), icon: RefreshCw, action: () => store.refreshRepo(id) },
  ]);
}
function repoMenu(e: MouseEvent, id: string) {
  const r = repo(id);
  openMenu(e, [
    { label: openRepos.value.has(id) ? t("explorer.fold") : t("explorer.unfold"), icon: ChevronRight, action: () => toggleRepo(id) },
    { label: t("explorer.refresh"), icon: RefreshCw, action: () => store.refreshRepo(id) },
    { separator: true },
    { label: t("explorer.newSessionOnRepo"), icon: Sparkles, action: () => store.createSession({ repoIds: [id], prompt: "" }) },
    { separator: true },
    { label: t("explorer.copyPath"), icon: Copy, action: () => r && copyText(r.path, t("explorer.pathCopied")) },
    store.isAdmin && store.workspace && { label: t("explorer.removeFromWorkspace"), icon: FolderMinus, danger: true, action: () => store.removeWorkspaceRepo(store.workspace!.id, id) },
  ]);
}
const changes = (id: string) => Object.keys(store.repoFiles[id]?.changed ?? {}).length;
// the file shown in the focused group
const isCurrent = (id: string, path: string) => {
  const g = L.findGroup(editor.state, editor.state.focused);
  const t = g?.tabs.find((x) => x.id === g.active);
  return store.view.kind === "session" && t?.kind === "file" && t.scope === "repo" && t.owner === id && t.path === path;
};
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col">
    <div class="flex shrink-0 gap-1 border-b px-2 py-1.5" role="tablist" :aria-label="t('explorer.sourceLabel')">
      <button type="button" role="tab" :aria-selected="mode === 'session'" :class="cn('flex h-7 flex-1 items-center justify-center gap-1.5 rounded text-xs', mode === 'session' ? 'bg-accent text-foreground' : 'text-muted-foreground hover:bg-accent/50')" @click="mode = 'session'"><GitBranch class="size-3.5" />{{ t("explorer.session") }}</button>
      <button type="button" role="tab" :aria-selected="mode === 'repos'" :class="cn('flex h-7 flex-1 items-center justify-center gap-1.5 rounded text-xs', mode === 'repos' ? 'bg-accent text-foreground' : 'text-muted-foreground hover:bg-accent/50')" @click="mode = 'repos'"><FolderGit2 class="size-3.5" />{{ t("explorer.repos") }}</button>
    </div>

    <ExplorerSearch ref="searchRef" :mode="mode" :class="searching ? 'min-h-0 flex-1' : 'shrink-0'" />

    <!-- the worktree of the selected session, changes coloured -->
    <section v-if="mode === 'session'" v-show="!searching" class="flex min-h-0 flex-1 flex-col">
      <p v-if="!store.selected" class="px-3 py-3 text-xs text-muted-foreground">{{ t("explorer.noSession") }}</p>
      <template v-else>
        <div class="flex items-center gap-1 px-3 pb-1 pt-2 text-[0.6875rem] uppercase tracking-wide text-muted-foreground">
          <span class="min-w-0 truncate" :title="store.selected.title">{{ store.selected.title }}</span>
          <span v-if="sessionChanges" class="ml-auto grid h-4 min-w-4 shrink-0 place-items-center rounded-full bg-amber-500/25 px-1 text-[0.625rem] text-amber-200" :title="t('explorer.changedByTitle', { count: sessionChanges })">{{ sessionChanges }}</span>
          <button type="button" :class="cn('rounded p-0.5 hover:bg-accent', !sessionChanges && 'ml-auto')" :title="t('explorer.refresh')" @click="store.loadFiles()"><RefreshCw class="size-3" /></button>
        </div>
        <div class="min-h-0 flex-1 overflow-y-auto pb-1 outline-none" tabindex="0" role="tree" @keydown="onSessionKey">
          <p v-if="!store.files[store.selectedId!]" class="px-4 py-0.5 text-xs text-muted-foreground">{{ t("explorer.reading") }}</p>
          <button
            v-for="row in sessionRows"
            :id="`srow-${row.node.path}`"
            :key="row.node.path"
            type="button"
            tabindex="-1"
            role="treeitem"
            :aria-expanded="row.node.dir ? row.open : undefined"
            :title="row.node.path"
            :class="cn('relative flex h-[1.375rem] w-full items-center gap-1 pr-2 text-left text-[0.8125rem] hover:bg-accent/40', isCurrentSession(row.node.path) && 'bg-accent', sCursor === row.node.path && 'ring-1 ring-inset ring-ring/60')"
            :style="{ paddingLeft: `${row.depth * 12 + 8}px` }"
            @click="activateSession(row)"
            @contextmenu="sessionMenu($event, row)"
          >
            <span v-for="d in row.depth" :key="d" class="pointer-events-none absolute inset-y-0 w-px bg-border/60" :style="{ left: `${(d - 1) * 12 + 14}px` }" />
            <ChevronRight v-if="row.node.dir" :class="cn('size-3.5 shrink-0 transition-transform', row.open && 'rotate-90')" />
            <span v-else class="size-3.5 shrink-0" />
            <component :is="fileIcon(row.node.name).icon" v-if="!row.node.dir" :class="cn('size-3.5 shrink-0', fileIcon(row.node.name).color)" />
            <span :class="cn('truncate', (row.node.change === 'M' || (row.node.dir && row.node.changes)) && 'text-amber-300', row.node.change === 'A' && 'text-emerald-300')">{{ row.node.name }}</span>
            <span v-if="row.node.change" :class="cn('ml-auto shrink-0 text-[0.6875rem] font-medium', row.node.change === 'A' ? 'text-emerald-300' : 'text-amber-300')">{{ row.node.change === "A" ? "A" : "M" }}</span>
            <span v-else-if="row.node.dir && row.node.changes" class="ml-auto size-1.5 shrink-0 rounded-full bg-amber-300" />
          </button>
        </div>
      </template>
    </section>

  <section v-else v-show="!searching" :class="cn('flex flex-col', reposOpen ? 'min-h-0 flex-1' : 'shrink-0')">
    <div class="flex items-center gap-1 px-2 pb-1 pt-2 text-[0.6875rem] uppercase tracking-wide text-muted-foreground">
      <button type="button" class="flex items-center gap-1.5 rounded px-1 uppercase tracking-wide hover:bg-accent/50" :aria-expanded="reposOpen" @click="reposOpen = !reposOpen">
        <ChevronRight :class="cn('size-3 transition-transform', reposOpen && 'rotate-90')" /><FolderGit2 class="size-3.5" /> {{ t("explorer.repos") }}
        <span class="tabular-nums">{{ store.wsRepos.length }}</span>
      </button>
      <button type="button" class="ml-auto rounded p-0.5 hover:bg-accent" :title="t('explorer.manageRepos')" @click="store.showWorkspace()"><Plus class="size-3.5" /></button>
    </div>
    <p v-if="reposOpen && !store.wsRepos.length" class="px-3 pb-2 text-xs text-muted-foreground">{{ t("explorer.noRepo") }} <button type="button" class="underline" @click="store.showWorkspace()">{{ t("explorer.addRepo") }}</button></p>
    <div v-show="reposOpen" class="min-h-0 flex-1 overflow-y-auto pb-1">
      <div v-for="r in store.wsRepos" :key="r.id">
        <div class="group flex h-[1.375rem] items-center hover:bg-accent/40" @contextmenu="repoMenu($event, r.id)">
          <button type="button" class="flex min-w-0 flex-1 items-center gap-0.5 pl-1.5 text-left text-[0.6875rem] font-semibold uppercase tracking-wide" @click="toggleRepo(r.id)">
            <ChevronRight :class="cn('size-3.5 shrink-0 transition-transform', openRepos.has(r.id) && 'rotate-90')" />
            <span class="truncate">{{ r.name }}</span>
          </button>
          <button type="button" class="mr-1 hidden rounded p-0.5 text-muted-foreground hover:bg-accent group-hover:block" :title="t('explorer.refresh')" @click="store.refreshRepo(r.id)"><RefreshCw class="size-3" /></button>
          <span v-if="changes(r.id)" class="mr-2 grid h-4 min-w-4 place-items-center rounded-full bg-amber-500/25 px-1 text-[0.625rem] text-amber-200" :title="t('explorer.uncommitted', { count: changes(r.id) })">{{ changes(r.id) }}</span>
        </div>
        <div v-if="openRepos.has(r.id)" class="outline-none" tabindex="0" role="tree" @keydown="onKey($event, r.id)">
          <p v-if="!store.repoFiles[r.id]" class="px-7 py-0.5 text-xs text-muted-foreground">{{ t("explorer.reading") }}</p>
          <p v-else-if="!store.repoFiles[r.id]!.files.length" class="px-7 py-0.5 text-xs text-muted-foreground">{{ t("explorer.emptyRepo") }}</p>
          <button
            v-for="row in rows[r.id]"
            :id="`row-${key(r.id, row.node.path)}`"
            :key="row.node.path"
            type="button"
            tabindex="-1"
            role="treeitem"
            :aria-expanded="row.node.dir ? row.open : undefined"
            :title="row.node.path"
            :class="cn('relative flex h-[1.375rem] w-full items-center gap-1 pr-2 text-left text-[0.8125rem] hover:bg-accent/40', isCurrent(r.id, row.node.path) && 'bg-accent', cursor === key(r.id, row.node.path) && 'ring-1 ring-inset ring-ring/60')"
            :style="{ paddingLeft: `${row.depth * 12 + 8}px` }"
            @click="activate(r.id, row)"
            @contextmenu="rowMenu($event, r.id, row)"
          >
            <!-- one faint guide per level, as in the editor -->
            <span v-for="d in row.depth" :key="d" class="pointer-events-none absolute inset-y-0 w-px bg-border/60" :style="{ left: `${(d - 1) * 12 + 14}px` }" />
            <ChevronRight v-if="row.node.dir" :class="cn('size-3.5 shrink-0 transition-transform', row.open && 'rotate-90')" />
            <span v-else class="size-3.5 shrink-0" />
            <component :is="fileIcon(row.node.name).icon" v-if="!row.node.dir" :class="cn('size-3.5 shrink-0', fileIcon(row.node.name).color)" />
            <span :class="cn('truncate', (row.node.change === 'M' || (row.node.dir && row.node.changes)) && 'text-amber-300', row.node.change === 'A' && 'text-emerald-300')">{{ row.node.name }}</span>
            <span v-if="row.node.change" :class="cn('ml-auto shrink-0 text-[0.6875rem] font-medium', row.node.change === 'A' ? 'text-emerald-300' : 'text-amber-300')">{{ row.node.change === "A" ? "U" : "M" }}</span>
            <span v-else-if="row.node.dir && row.node.changes" class="ml-auto size-1.5 shrink-0 rounded-full bg-amber-300" />
          </button>
        </div>
      </div>
    </div>
  </section>
  </div>
</template>
