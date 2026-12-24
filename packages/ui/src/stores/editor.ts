import { defineStore } from "pinia";
import { ref, watch } from "vue";
import { mobileDetail } from "@/lib/mobile";
import * as L from "@/lib/editorlayout";
import { useMaalem } from "@/stores/maalem";

/** The editor area of this window: tab groups and splits, remembered per workspace. */
export const useEditor = defineStore("editor", () => {
  const maalem = useMaalem();
  const state = ref<L.EditorState>(L.defaultState());
  /** id of the tab being dragged, so every group can show where it would land */
  const dragging = ref<string | null>(null);
  const keyOf = (ws: string | undefined) => `maalem.layout.${ws ?? "none"}`;

  // each workspace has its own arrangement
  watch(
    () => maalem.workspace?.id,
    (ws) => {
      const saved = localStorage.getItem(keyOf(ws));
      state.value = saved ? L.restore(JSON.parse(saved)) : L.defaultState();
    },
    { immediate: true },
  );
  watch(
    state,
    (s) => {
      const ws = maalem.workspace?.id;
      if (ws) localStorage.setItem(keyOf(ws), JSON.stringify(s));
    },
    { deep: true },
  );

  /** Any open from the outside brings the editor back in front of the other pages (team, task…). */
  const front = () => (maalem.view = { kind: "session" });
  const open = (spec: L.TabSpec, groupId?: string) => {
    front();
    return L.openTab(state.value, spec, groupId);
  };
  const openPanel = (panel: L.Panel, groupId?: string) => open({ kind: "panel", panel }, groupId);
  /** A line to bring into view in a file tab (from a search hit). `n` makes asking twice for the same line work. */
  const reveal = ref<{ scope: "repo" | "session"; owner: string; path: string; line: number; n: number } | null>(null);
  let revealCount = 0;
  /** Opened for itself this time, not for a line found in it. */
  const forget = (scope: "repo" | "session", owner: string, path: string) => {
    const r = reveal.value;
    if (r?.scope === scope && r.owner === owner && r.path === path) reveal.value = null;
  };
  const openRepoFile = (repoId: string, path: string, line?: number) => {
    mobileDetail.value = true; // a phone shows the list or the file, not both
    open({ kind: "file", scope: "repo", owner: repoId, path });
    if (line) reveal.value = { scope: "repo", owner: repoId, path, line, n: ++revealCount };
    else forget("repo", repoId, path);
  };
  /** A document to show as it reads rather than its changes: opened from the list of documents. */
  const reading = ref<{ owner: string; path: string } | null>(null);
  const openDocument = (sessionId: string, path: string) => {
    openSessionFile(sessionId, path);
    reading.value = { owner: sessionId, path };
  };
  const openSessionFile = (sessionId: string, path: string, line?: number) => {
    mobileDetail.value = true;
    reading.value = null;
    open({ kind: "file", scope: "session", owner: sessionId, path });
    if (line) reveal.value = { scope: "session", owner: sessionId, path, line, n: ++revealCount };
    else forget("session", sessionId, path);
  };

  return {
    state,
    dragging,
    open,
    openPanel,
    reveal,
    openRepoFile,
    openSessionFile,
    reading,
    openDocument,
    activate: (g: string, t: string) => L.activate(state.value, g, t),
    close: (t: string) => L.closeTab(state.value, t),
    closeOthers: (t: string) => L.closeOthers(state.value, t),
    move: (t: string, g: string, i?: number) => L.moveTab(state.value, t, g, i),
    split: (g: string, side: L.Side, t: string) => L.splitTab(state.value, g, side, t),
    /** Show a view (or file) in a new group next to `g`: opens it first when it is not open anywhere. */
    openBeside: (g: string, side: L.Side, spec: L.TabSpec) => {
      const tab = L.openTab(state.value, spec, g);
      L.splitTab(state.value, g, side, tab.id);
    },
    /** Close every tab of a group, which removes the group when it is not the last one. */
    closeGroup: (g: string) => L.closeGroup(state.value, g),
    groupCount: () => L.groups(state.value.root).length,
    reset: () => (state.value = L.defaultState()),
  };
});
