<script setup lang="ts">
import { CaseSensitive, ChevronRight, Ellipsis, Regex, WholeWord, X } from "@lucide/vue";
import type { SearchHit } from "@maalem/protocol";
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { searches } from "@/lib/explorerstate";
import { fileIcon } from "@/lib/fileicon";
import { cn } from "@/lib/utils";
import { useEditor } from "@/stores/editor";
import { useMaalem } from "@/stores/maalem";

/** Search of the explorer: file names (instant, from the listing) and file contents with include/exclude globs (by the daemon, `git grep`). */
const props = defineProps<{ mode: "session" | "repos" }>();
const { t } = useI18n();
const store = useMaalem();
const editor = useEditor();

const field = <K extends keyof (typeof searches)["session"]>(k: K) => computed({ get: () => searches[props.mode][k], set: (v) => (searches[props.mode][k] = v) });
const [query, regex, caseSensitive, wholeWord] = [field("query"), field("regex"), field("caseSensitive"), field("wholeWord")];
const [include, exclude, details] = [field("include"), field("exclude"), field("details")];
const loading = ref(false);
const error = ref("");
const truncated = ref(false);
/** One place that was searched: the selected session, or one repository of the workspace. */
interface Place {
  key: string;
  label: string;
  open: (path: string, line?: number) => void;
  files: string[];
  run: (o: Parameters<typeof store.search>[1]) => ReturnType<typeof store.search>;
}
const places = computed<Place[]>(() => {
  if (props.mode === "session") {
    const id = store.selectedId;
    return id ? [{ key: id, label: "", open: (p, l) => editor.openSessionFile(id, p, l), files: store.files[id] ?? [], run: (o) => store.search({ session: id }, o) }] : [];
  }
  return store.wsRepos.map((r) => ({ key: r.id, label: store.wsRepos.length > 1 ? r.name : "", open: (p, l) => editor.openRepoFile(r.id, p, l), files: store.repoFiles[r.id]?.files ?? [], run: (o) => store.search({ repo: r.id }, o) }));
});

const active = computed(() => query.value.trim().length > 0);
const matcher = computed<((s: string) => boolean) | null>(() => {
  const q = query.value.trim();
  if (!q) return null;
  try {
    const re = new RegExp(regex.value ? q : q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), caseSensitive.value ? "" : "i");
    return (s) => re.test(s);
  } catch {
    return null; // an incomplete regex: the daemon reports it
  }
});
/** Names that match, in every place (the whole path, so `src/lib` finds the folder's files). */
const nameHits = computed(() => {
  const m = matcher.value;
  if (!m) return [] as { place: Place; path: string }[];
  const out: { place: Place; path: string }[] = [];
  for (const place of places.value) for (const f of place.files) if (m(f) && out.length < 100) out.push({ place, path: f });
  return out;
});

interface Group { place: Place; path: string; hits: SearchHit[] }
const groups = ref<Group[]>([]);
const folded = ref(new Set<string>());
let seq = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
async function run() {
  const my = ++seq;
  if (!active.value || !places.value.length) {
    groups.value = [];
    loading.value = false;
    return;
  }
  loading.value = true;
  const opts = { query: query.value, regex: regex.value, caseSensitive: caseSensitive.value, wholeWord: wholeWord.value, include: include.value, exclude: exclude.value };
  const results = await Promise.all(places.value.map(async (place) => ({ place, r: await place.run(opts) })));
  if (my !== seq) return; // a newer search is on its way
  error.value = results.find((x) => x.r.error)?.r.error ?? "";
  truncated.value = results.some((x) => x.r.truncated);
  const out: Group[] = [];
  for (const { place, r } of results) {
    const byPath = new Map<string, SearchHit[]>();
    for (const h of r.hits) (byPath.get(h.path) ?? byPath.set(h.path, []).get(h.path)!).push(h);
    for (const [path, hits] of byPath) out.push({ place, path, hits });
  }
  groups.value = out;
  folded.value = new Set();
  loading.value = false;
}
watch([query, regex, caseSensitive, wholeWord, include, exclude, () => props.mode, () => store.selectedId], () => {
  clearTimeout(timer);
  if (!active.value) return void run();
  timer = setTimeout(run, 300); // typing: wait for a pause
});
if (active.value) void run(); // back to a search left open
onBeforeUnmount(() => clearTimeout(timer));

const total = computed(() => groups.value.reduce((n, g) => n + g.hits.length, 0));
const gk = (g: Group) => `${g.place.key}\0${g.path}`;
function toggle(g: Group) {
  const s = new Set(folded.value);
  if (s.has(gk(g))) s.delete(gk(g));
  else s.add(gk(g));
  folded.value = s;
}
const base = (p: string) => p.slice(p.lastIndexOf("/") + 1);
const dir = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
const toggleBtn = (on: boolean) => cn("grid size-5 place-items-center rounded text-muted-foreground hover:bg-accent", on && "bg-accent text-foreground ring-1 ring-ring/50");
defineExpose({ clear: () => (query.value = ""), active });
</script>

<template>
  <div class="flex min-h-0 flex-col">
    <div class="shrink-0 space-y-1 pb-1.5 pl-[26px] pr-3 max-md:pl-3 max-md:pt-1.5">
      <div class="relative">
        <input
          v-model="query"
          type="text"
          class="h-7 w-full rounded-md border bg-background pl-2 pr-[4.5rem] text-xs"
          :placeholder="t('explorerSearch.placeholder')"
          :aria-label="t('explorerSearch.ariaSearch')"
          @keydown.esc="query = ''"
        />
        <div class="absolute right-1 top-1 flex items-center gap-0.5">
          <button type="button" :class="toggleBtn(caseSensitive)" :title="t('explorerSearch.matchCase')" :aria-label="t('explorerSearch.matchCase')" :aria-pressed="caseSensitive" @click="caseSensitive = !caseSensitive"><CaseSensitive class="size-3.5" /></button>
          <button type="button" :class="toggleBtn(wholeWord)" :title="t('explorerSearch.wholeWord')" :aria-label="t('explorerSearch.wholeWord')" :aria-pressed="wholeWord" @click="wholeWord = !wholeWord"><WholeWord class="size-3.5" /></button>
          <button type="button" :class="toggleBtn(regex)" :title="t('explorerSearch.regex')" :aria-label="t('explorerSearch.regex')" :aria-pressed="regex" @click="regex = !regex"><Regex class="size-3.5" /></button>
        </div>
      </div>
      <button v-if="query || details" type="button" class="flex items-center gap-1 text-[0.6875rem] text-muted-foreground hover:text-foreground" :aria-expanded="details" @click="details = !details"><Ellipsis class="size-3.5" />{{ t("explorerSearch.includeExclude") }}</button>
      <template v-if="details">
        <input v-model="include" class="h-7 w-full rounded-md border bg-background px-2 text-xs" :placeholder="t('explorerSearch.includePlaceholder')" :aria-label="t('explorerSearch.includeLabel')" />
        <input v-model="exclude" class="h-7 w-full rounded-md border bg-background px-2 text-xs" :placeholder="t('explorerSearch.excludePlaceholder')" :aria-label="t('explorerSearch.excludeLabel')" />
      </template>
    </div>

    <div v-if="active" class="min-h-0 flex-1 overflow-y-auto pb-2 text-[0.8125rem]" aria-live="polite">
      <p v-if="!places.length" class="px-3 py-2 text-xs text-muted-foreground">{{ mode === "session" ? t("explorerSearch.noSession") : t("explorerSearch.noRepo") }}</p>
      <p v-if="error" class="px-3 py-2 text-xs text-red-400">{{ error }}</p>

      <section v-if="nameHits.length">
        <div class="px-3 pb-0.5 pt-2 text-[0.6875rem] uppercase tracking-wide text-muted-foreground">{{ t("explorerSearch.files") }} <span class="tabular-nums">{{ nameHits.length }}</span></div>
        <button v-for="n in nameHits" :key="`${n.place.key}\0${n.path}`" type="button" class="flex h-[1.375rem] w-full items-center gap-1.5 px-3 text-left hover:bg-accent/40" :title="n.path" @click="n.place.open(n.path)">
          <component :is="fileIcon(base(n.path)).icon" :class="cn('size-3.5 shrink-0', fileIcon(base(n.path)).color)" />
          <span class="truncate">{{ base(n.path) }}</span>
          <span class="truncate text-[0.6875rem] text-muted-foreground">{{ n.place.label ? `${n.place.label}/` : "" }}{{ dir(n.path) }}</span>
        </button>
      </section>

      <section>
        <div class="flex items-center gap-1 px-3 pb-0.5 pt-2 text-[0.6875rem] uppercase tracking-wide text-muted-foreground">
          {{ t("explorerSearch.content") }}
          <span v-if="loading">…</span>
          <span v-else class="normal-case tabular-nums">{{ t("explorerSearch.resultsIn", { results: t("explorerSearch.results", { count: total }, total), files: t("explorerSearch.inFiles", { count: groups.length }, groups.length) }) }}</span>
          <button v-if="query" type="button" class="ml-auto rounded p-0.5 hover:bg-accent" :title="t('explorerSearch.clear')" :aria-label="t('explorerSearch.clear')" @click="query = ''"><X class="size-3.5" /></button>
        </div>
        <p v-if="!loading && !groups.length && !error" class="px-3 py-1 text-xs text-muted-foreground">{{ t("explorerSearch.noContentResult") }}</p>
        <div v-for="g in groups" :key="gk(g)">
          <button type="button" class="flex h-[1.375rem] w-full items-center gap-1 px-2 text-left hover:bg-accent/40" :title="g.path" :aria-expanded="!folded.has(gk(g))" @click="toggle(g)">
            <ChevronRight :class="cn('size-3.5 shrink-0 transition-transform', !folded.has(gk(g)) && 'rotate-90')" />
            <component :is="fileIcon(base(g.path)).icon" :class="cn('size-3.5 shrink-0', fileIcon(base(g.path)).color)" />
            <span class="truncate">{{ base(g.path) }}</span>
            <span class="truncate text-[0.6875rem] text-muted-foreground">{{ g.place.label ? `${g.place.label}/` : "" }}{{ dir(g.path) }}</span>
            <span class="ml-auto shrink-0 rounded-full bg-accent px-1.5 text-[0.625rem] tabular-nums">{{ g.hits.length }}</span>
          </button>
          <template v-if="!folded.has(gk(g))">
            <button v-for="h in g.hits" :key="h.line" type="button" class="flex h-[1.375rem] w-full items-center gap-2 pl-8 pr-2 text-left font-mono text-[0.75rem] hover:bg-accent/40" :title="`${g.path}:${h.line}`" @click="g.place.open(g.path, h.line)">
              <span class="w-8 shrink-0 text-right text-[0.6875rem] tabular-nums text-muted-foreground">{{ h.line }}</span>
              <span class="truncate">{{ h.text.trim() }}</span>
            </button>
          </template>
        </div>
        <p v-if="truncated" class="px-3 py-1 text-xs text-amber-300">{{ t("explorerSearch.truncated") }}</p>
      </section>
    </div>
  </div>
</template>
