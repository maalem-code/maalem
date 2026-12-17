<script setup lang="ts">
import { ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown, File, Folder, FolderOpen, RefreshCw, Search, X } from "@lucide/vue";
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { Button } from "@/components/ui/button";
import { ancestors, buildTree, dirsWithChanges, flatten, highlightRuns, search, type Row } from "@/lib/filetree";
import { cn } from "@/lib/utils";

const props = defineProps<{
  paths: string[];
  changed: Record<string, "A" | "M">;
  /** The file currently shown by the viewer. */
  current?: string;
  /** Identifies what is browsed (session or repository id): open folders are remembered per scope. */
  scope: string;
  changedLabel?: string;
}>();
const emit = defineEmits<{ open: [path: string]; refresh: [] }>();
const sid = computed(() => props.scope);
const paths = computed(() => props.paths);
const changed = computed(() => props.changed);
const nChanged = computed(() => Object.keys(changed.value).length);
const tree = computed(() => buildTree(paths.value, changed.value));

const query = ref("");
const onlyChanged = ref(false);
const input = ref<HTMLInputElement>();
const box = ref<HTMLElement>();
// open directories, remembered per session
const openDirs = ref<Record<string, Set<string>>>({});
const seeded = new Set<string>();
const expanded = computed(() => (openDirs.value[sid.value] ??= new Set()));
const cursor = ref(0);

// First time a session's tree arrives: open the directories where the agent worked (or the first level if it did nothing).
watch(
  tree,
  (t) => {
    if (!t.length || seeded.has(sid.value)) return;
    seeded.add(sid.value);
    const set = new Set(dirsWithChanges(t));
    for (const a of props.current ? ancestors(t, props.current) : []) set.add(a);
    openDirs.value[sid.value] = set;
  },
  { immediate: true },
);
// Opening a file from elsewhere (or a search result) reveals it in the tree.
watch(
  () => props.current,
  (p) => {
    if (!p) return;
    for (const a of ancestors(tree.value, p)) expanded.value.add(a);
    openDirs.value = { ...openDirs.value };
  },
);

const rows = computed<Row[]>(() => flatten(tree.value, expanded.value, onlyChanged.value));
const results = computed(() => (query.value.trim() ? search(query.value, paths.value) : []));
const searching = computed(() => !!query.value.trim());
const count = computed(() => (searching.value ? results.value.length : rows.value.length));
watch([query, onlyChanged, sid], () => (cursor.value = 0));

const current = computed(() => props.current);

function toggle(path: string) {
  const s = expanded.value;
  s.has(path) ? s.delete(path) : s.add(path);
  openDirs.value = { ...openDirs.value };
}
function collapseAll() {
  openDirs.value[sid.value] = new Set();
}
function expandAll() {
  const all: string[] = [];
  const walk = (l: typeof tree.value) => l.forEach((n) => n.dir && (all.push(n.path), walk(n.children)));
  walk(tree.value);
  openDirs.value[sid.value] = new Set(all);
}
function activate(i: number) {
  if (searching.value) {
    const m = results.value[i];
    if (m) emit('open', m.path);
    return;
  }
  const r = rows.value[i];
  if (!r) return;
  r.node.dir ? toggle(r.node.path) : emit('open', r.node.path);
}
async function move(to: number) {
  cursor.value = Math.max(0, Math.min(count.value - 1, to));
  await nextTick();
  box.value?.querySelector(`[data-i="${cursor.value}"]`)?.scrollIntoView({ block: "nearest" });
}
function onKey(e: KeyboardEvent) {
  if (e.key === "ArrowDown") (e.preventDefault(), move(cursor.value + 1));
  else if (e.key === "ArrowUp") (e.preventDefault(), move(cursor.value - 1));
  else if (e.key === "Home") (e.preventDefault(), move(0));
  else if (e.key === "End") (e.preventDefault(), move(count.value - 1));
  else if (e.key === "Enter") (e.preventDefault(), activate(cursor.value));
  else if (e.key === "Escape") query.value ? (query.value = "") : (e.target as HTMLElement).blur();
  else if (!searching.value && (e.key === "ArrowRight" || e.key === "ArrowLeft")) {
    const r = rows.value[cursor.value];
    if (!r) return;
    e.preventDefault();
    if (r.node.dir) {
      if (e.key === "ArrowRight" && !r.open) toggle(r.node.path);
      else if (e.key === "ArrowLeft" && r.open) toggle(r.node.path);
      else if (e.key === "ArrowLeft") {
        const up = rows.value.findLastIndex((x, i) => i < cursor.value && x.depth < r.depth);
        if (up >= 0) move(up);
      } else move(cursor.value + 1);
    } else if (e.key === "ArrowLeft") {
      const up = rows.value.findLastIndex((x, i) => i < cursor.value && x.depth < r.depth);
      if (up >= 0) move(up);
    }
  }
}
// "/" focuses the filter from anywhere in the Code tab (like most code hosts)
function globalKey(e: KeyboardEvent) {
  if (e.key === "/" && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) {
    e.preventDefault();
    input.value?.focus();
  }
}
onMounted(() => window.addEventListener("keydown", globalKey));
onBeforeUnmount(() => window.removeEventListener("keydown", globalKey));

const BADGE = { A: "text-emerald-400", M: "text-amber-400" } as const;
</script>

<template>
  <div class="flex w-80 shrink-0 flex-col border-r">
    <div class="flex items-center gap-1 border-b p-2">
      <div class="relative min-w-0 flex-1">
        <Search class="pointer-events-none absolute left-2 top-2 size-3.5 text-muted-foreground" />
        <input
          ref="input"
          v-model="query"
          placeholder="Aller au fichier…  ( / )"
          class="h-8 w-full rounded-md border bg-background pl-7 pr-7 text-xs outline-none focus:ring-1 focus:ring-ring"
          @keydown="onKey"
        />
        <button v-if="query" type="button" class="absolute right-2 top-2 text-muted-foreground hover:text-foreground" @click="query = ''"><X class="size-3.5" /></button>
      </div>
      <Button variant="ghost" size="icon" class="size-8 shrink-0" title="Tout replier" @click="collapseAll"><ChevronsDownUp class="size-4" /></Button>
      <Button variant="ghost" size="icon" class="size-8 shrink-0" title="Tout déplier" @click="expandAll"><ChevronsUpDown class="size-4" /></Button>
      <Button variant="ghost" size="icon" class="size-8 shrink-0" title="Relire les fichiers" @click="emit('refresh')"><RefreshCw class="size-4" /></Button>
    </div>
    <div class="flex items-center gap-2 px-3 py-1.5 text-[11px] text-muted-foreground">
      <label :class="cn('flex cursor-pointer items-center gap-1.5', !nChanged && 'opacity-50')" title="Fichiers ajoutés ou modifiés (depuis le début de la session, ou depuis le dernier commit pour un dépôt)">
        <input v-model="onlyChanged" type="checkbox" class="accent-primary" :disabled="!nChanged" /> modifiés ({{ nChanged }})
      </label>
      <span class="ml-auto">{{ searching ? `${results.length} résultat(s)` : `${paths.length} fichier(s)` }} · lecture seule</span>
    </div>

    <nav ref="box" class="min-h-0 flex-1 overflow-y-auto pb-2" role="tree" tabindex="-1">
      <template v-if="searching">
        <button
          v-for="(m, i) in results"
          :key="m.path"
          type="button"
          :data-i="i"
          :class="cn('flex w-full items-center gap-2 px-3 py-1 text-left font-mono text-xs hover:bg-accent/50', m.path === current && 'bg-accent', i === cursor && 'ring-1 ring-inset ring-ring')"
          :title="m.path"
          @click="((cursor = i), emit('open', m.path))"
        >
          <File :class="cn('size-3.5 shrink-0', changed[m.path] ? BADGE[changed[m.path]!] : 'text-muted-foreground')" />
          <span class="truncate"><template v-for="(r, k) in highlightRuns(m.path, m.hits)" :key="k"><mark v-if="r.hit" class="bg-transparent font-semibold text-primary underline">{{ r.text }}</mark><template v-else>{{ r.text }}</template></template></span>
        </button>
        <p v-if="!results.length" class="px-3 py-3 text-xs text-muted-foreground">Aucun fichier ne correspond.</p>
      </template>
      <template v-else>
        <button
          v-for="(r, i) in rows"
          :key="r.node.path"
          type="button"
          role="treeitem"
          :aria-expanded="r.node.dir ? r.open : undefined"
          :data-i="i"
          :class="cn('flex w-full items-center gap-1.5 py-1 pr-3 text-left font-mono text-xs hover:bg-accent/50', !r.node.dir && r.node.path === current && 'bg-accent', i === cursor && 'ring-1 ring-inset ring-ring')"
          :style="{ paddingLeft: `${8 + r.depth * 14}px` }"
          :title="r.node.path"
          @click="((cursor = i), activate(i))"
        >
          <template v-if="r.node.dir">
            <component :is="r.open ? ChevronDown : ChevronRight" class="size-3.5 shrink-0 text-muted-foreground" />
            <component :is="r.open ? FolderOpen : Folder" class="size-3.5 shrink-0 text-muted-foreground" />
            <span class="truncate">{{ r.node.name }}</span>
            <span v-if="r.node.changes" class="ml-auto shrink-0 rounded bg-amber-500/15 px-1 text-[10px] text-amber-300">{{ r.node.changes }}</span>
          </template>
          <template v-else>
            <span class="size-3.5 shrink-0" />
            <File :class="cn('size-3.5 shrink-0', r.node.change ? BADGE[r.node.change] : 'text-muted-foreground')" />
            <span :class="cn('truncate', r.node.change && BADGE[r.node.change])">{{ r.node.name }}</span>
            <span v-if="r.node.change" :class="cn('ml-auto shrink-0 text-[10px] font-semibold', BADGE[r.node.change])" :title="r.node.change === 'A' ? 'ajouté' : 'modifié'">{{ r.node.change }}</span>
          </template>
        </button>
        <p v-if="!rows.length" class="px-3 py-3 text-xs text-muted-foreground">{{ onlyChanged ? "Rien n'a changé depuis le début de la session." : "Aucun fichier." }}</p>
      </template>
    </nav>
  </div>
</template>
