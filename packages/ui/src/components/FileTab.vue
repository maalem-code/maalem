<script setup lang="ts">
import { computed, watch } from "vue";
import { useI18n } from "vue-i18n";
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

const file = computed(() => {
  const c = props.scope === "repo" ? store.repoFile(props.owner, props.path) : store.sessionFile(props.owner, props.path);
  return { path: props.path, ...(c ?? {}) };
});
const badge = computed(() => {
  const c = props.scope === "repo" ? store.repoFiles[props.owner]?.changed[props.path] : store.changedFiles[props.owner]?.[props.path];
  if (!c) return undefined;
  return props.scope === "repo" ? (c === "A" ? t("fileTab.repoAdded") : t("fileTab.repoModified")) : c === "A" ? t("fileTab.sessionAdded") : t("fileTab.sessionModified");
});
</script>

<template>
  <div class="flex h-full min-h-0"><FileViewer :file="file" :badge="badge" :reveal="reveal" /></div>
</template>
