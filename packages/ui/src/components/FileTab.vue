<script setup lang="ts">
import { FoldVertical, UnfoldVertical } from "@lucide/vue";
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { fileDiffOf, parseDiff } from "@/lib/diff";
import { besideFile, type FileLink } from "@/lib/filelink";
import FileDiffView from "./FileDiffView.vue";
import FileViewer from "./FileViewer.vue";
import { useEditor } from "@/stores/editor";
import { useMaalem } from "@/stores/maalem";

/** One file in an editor tab: a repository's checkout (read-only) or a session's worktree. */
const props = defineProps<{ scope: "repo" | "session"; owner: string; path: string }>();
const { t } = useI18n();
const store = useMaalem();
const editor = useEditor();
const reveal = computed(() => {
  const r = editor.reveal;
  return r && r.scope === props.scope && r.owner === props.owner && r.path === props.path ? { line: r.line, n: r.n } : undefined;
});

const load = () => (props.scope === "repo" ? store.loadRepoFile(props.owner, props.path) : store.loadSessionFile(props.owner, props.path));
watch(() => [props.scope, props.owner, props.path], load, { immediate: true });
// the agent keeps writing: re-read a session's file whenever its diff changes
watch(
  () => (props.scope === "session" ? store.diffs[props.owner] : null),
  (d) => d && load(),
);

// a link of a document goes to the file next to it
function openLinked(link: FileLink) {
  const path = besideFile(props.path, link.path);
  if (path) (props.scope === "repo" ? editor.openRepoFile : editor.openSessionFile)(props.owner, path, link.line);
}

// a repository's file: when its listing was read again
watch(() => (props.scope === "repo" ? store.repoFiles[props.owner] : null), (l, before) => l && before && load());

const file = computed(() => {
  const c = props.scope === "repo" ? store.repoFile(props.owner, props.path) : store.sessionFile(props.owner, props.path);
  return { path: props.path, ...(c ?? {}) };
});
const badge = computed(() => {
  const c = props.scope === "repo" ? store.repoFiles[props.owner]?.changed[props.path] : store.changedFiles[props.owner]?.[props.path];
  if (!c) return undefined;
  return props.scope === "repo" ? (c === "A" ? t("fileTab.repoAdded") : t("fileTab.repoModified")) : c === "A" ? t("fileTab.sessionAdded") : t("fileTab.sessionModified");
});

// ---- a changed file opens on what changed; the rest unfolds around it
const repoDiff = ref<string>(); // undefined: not known yet
const diff = computed(() => (props.scope === "session" ? fileDiffOf(store.diffs[props.owner] ?? [], props.path) : (repoDiff.value ?? "")));
watch(
  () => [props.scope, props.owner, props.path, badge.value, props.scope === "repo" ? store.repoFiles[props.owner] : null] as const,
  async ([scope, owner, path, changed], [, ownerBefore, pathBefore] = [] as never) => {
    if (owner !== ownerBefore || path !== pathBefore) repoDiff.value = undefined; // never another file's
    if (!changed) return void (repoDiff.value = "");
    if (scope === "session") return void (!store.diffs[owner] && owner === store.selectedId && store.refreshDiff());
    if (!store.isAdmin || !store.workspace) return void (repoDiff.value = "");
    const r = await store.folderDiff(store.workspace.id, store.historyAgent, undefined, owner, path, true);
    if (owner === props.owner && path === props.path) repoDiff.value = r.diff;
  },
  { immediate: true },
);
const all = ref(false);
// a changed document can also be looked at as it reads
const renders = computed(() => /\.(md|markdown|html?|svg)$/i.test(props.path));
const rendered = ref(false);
watch(() => [props.scope, props.owner, props.path], () => (all.value = rendered.value = false));
watch(() => editor.reading, (r) => { if (r && props.scope === "session" && r.owner === props.owner && r.path === props.path) rendered.value = true; }, { immediate: true });
const content = computed(() => { const f = file.value as { content?: string; truncated?: boolean; binary?: boolean }; return f.truncated || f.binary ? "" : f.content; }); // "": it can be read no further, the folds stay closed
// a search result points at a line of the file, which may not have changed: the file itself then
// (nor for a change without lines: renamed, emptied, binary)
const hasChanges = computed(() => !!parseDiff(diff.value)[0]?.lines.length);
// known to have changed, and its changes are on their way: drawing the whole file first would only make it jump
// (a session's come with the session, and may never come for one that is not selected)
const waiting = computed(() => props.scope === "repo" && !!badge.value && !reveal.value && !rendered.value && repoDiff.value === undefined);
const asFile = computed(() => !!reveal.value || rendered.value || !hasChanges.value);
</script>

<template>
  <div class="flex h-full min-h-0 flex-col">
    <div v-if="waiting" class="flex h-8 shrink-0 items-center border-b px-4 font-mono text-xs" aria-busy="true"><span class="min-w-0 truncate">{{ path }}</span></div>
    <template v-else-if="!asFile">
      <div class="flex h-8 shrink-0 items-center gap-2 border-b px-4 font-mono text-xs"><span class="mr-auto min-w-0 truncate">{{ path }}</span>
        <button v-if="renders" type="button" class="shrink-0 rounded px-1.5 text-muted-foreground hover:bg-accent hover:text-foreground" @click="rendered = true">{{ t("artifacts.preview") }}</button>
        <button type="button" class="grid size-6 shrink-0 place-items-center rounded text-muted-foreground hover:bg-accent hover:text-foreground" :title="all ? t('diffLines.onlyChanges') : t('diffLines.wholeFile')" :aria-label="all ? t('diffLines.onlyChanges') : t('diffLines.wholeFile')" @click="all = !all"><FoldVertical v-if="all" class="size-3.5" /><UnfoldVertical v-else class="size-3.5" /></button>
      </div>
      <div class="min-h-0 flex-1 overflow-y-auto"><FileDiffView :key="`${owner}/${path}`" :diff="diff" :content="content" :all="all" /></div>
    </template>
    <div v-else class="flex min-h-0 flex-1"><FileViewer :file="file" :badge="badge" :reveal="reveal" @file="openLinked">
      <button v-if="rendered && hasChanges" type="button" class="shrink-0 rounded px-1.5 text-muted-foreground hover:bg-accent" @click="rendered = false">{{ t("diffLines.onlyChanges") }}</button>
    </FileViewer></div>
  </div>
</template>
