import type { PreviewState } from "@maalem/protocol";
import { computed, ref, watch } from "vue";
import { toast } from "vue-sonner";
import { t } from "@/i18n";
import { previewTabs } from "@/extensions/host";
import { imageCalls, viewableFiles } from "@/lib/artifacts";
import * as L from "@/lib/editorlayout";
import { isMobile, mobileDetail } from "@/lib/mobile";
import { usefulPreviewKeys } from "@/lib/previewpanels";
import { enabledPreviewKeys } from "@/lib/previewtabs";
import { useEditor } from "@/stores/editor";
import { useMaalem } from "@/stores/maalem";

/** The sub-views of the Aperçu: the core ones, then whatever extensions contribute. Chosen in the left panel, shown by PreviewView. */
export const previewSub = ref<string>("services");
/** The human wants every panel, the ones with nothing to show included. */
export const showAllPreviews = ref(false);
/** Every sub-view that exists, whatever the workspace shows. */
export const allPreviewEntries = computed<{ key: string; label: string }[]>(() => [
  { key: "services", label: "Services" },
  { key: "web", label: "Web" },
  { key: "api", label: "API" },
  { key: "artifacts", label: t("artifacts.title") },
  ...previewTabs.value.map((p) => ({ key: `ext:${p.ext}:${p.id}`, label: p.label })),
]);
/** The sub-views this workspace allows (a phone app: the simulator; a web app: the web view; …). */
const allowedEntries = computed(() => {
  const keep = enabledPreviewKeys(useMaalem().setting<string>("preview.tabs"), allPreviewEntries.value.map((e) => e.key));
  return allPreviewEntries.value.filter((e) => keep.includes(e.key));
});

/** The panel a person is looking at is never taken away from under them. */
const onScreen = () => L.groups(useEditor().state.root).some((g) => g.tabs.some((x) => x.id === g.active && x.kind === "panel" && x.panel === "preview"));

const usefulKeys = computed(() => {
  const store = useMaalem();
  const id = store.selectedId ?? "";
  const hasArtifacts = () => viewableFiles(store.changedFiles[id] ?? {}).length > 0 || imageCalls(store.transcript).length > 0;
  return usefulPreviewKeys(allowedEntries.value.map((e) => e.key), store.previewStates[id], hasArtifacts);
});
/** The sub-views offered for the selected session: those with something to show, or asked for by its agent. */
export const previewEntries = computed(() => {
  if (showAllPreviews.value) return allowedEntries.value;
  const open = onScreen() ? previewSub.value : undefined;
  return allowedEntries.value.filter((e) => e.key === open || usefulKeys.value.includes(e.key));
});
/** The others: a menu of the activity bar, or the "show all" button of a phone. */
export const hiddenPreviewEntries = computed(() => allowedEntries.value.filter((e) => !previewEntries.value.includes(e)));
/** How many the "show all" button would add. */
export const hiddenPreviewCount = computed(() => allowedEntries.value.filter((e) => !usefulKeys.value.includes(e.key)).length);

function showForAgent(key: string, label: string) {
  const store = useMaalem();
  const editor = useEditor();
  const open = () => {
    previewSub.value = key;
    if (isMobile.value) {
      editor.openPanel("preview");
      mobileDetail.value = true;
      return;
    }
    const groups = L.groups(editor.state.root);
    const holder = groups.find((g) => g.tabs.some((x) => x.kind === "panel" && x.panel === "preview"));
    // beside the conversation rather than over it
    if (holder) editor.openPanel("preview");
    else editor.openBeside(editor.state.focused, "right", { kind: "panel", panel: "preview" });
  };
  // never pull someone away from a page they are on; on a phone, never from what they are reading
  if (store.view.kind === "session" && !isMobile.value) open();
  else toast(t("preview.agentShows", { panel: label }), { action: { label: t("preview.open"), onClick: open } });
}

/** Called once from App's setup (the store needs pinia, which is not there when this module loads). */
export function watchPreviewEntries() {
  const store = useMaalem();
  watch(previewEntries, (list) => {
    if (!list.some((e) => e.key === previewSub.value)) previewSub.value = list[0]?.key ?? "services";
  }, { immediate: true });

  const ask = () => {
    if (store.selectedId && store.connected) store.send({ t: "preview_state", session: store.selectedId });
  };
  const visible = () => document.visibilityState === "visible" && ask();
  document.addEventListener("visibilitychange", visible);
  watch(() => [store.selectedId, store.connected], () => ((showAllPreviews.value = false), ask()), { immediate: true });
  setInterval(visible, 10_000); // servers, emulators and machines come and go

  watch(() => store.agentPreview, (a) => {
    if (!a) return;
    const state: PreviewState = store.previewStates[a.session] ?? { hidden: [], shown: [] };
    const without = (list: string[]) => list.filter((k) => k !== a.panel);
    store.previewStates[a.session] = a.action === "show"
      ? { ...state, hidden: without(state.hidden), shown: [...without(state.shown), a.panel], ...(a.url && (a.panel === "web" || a.panel === "api") ? { [a.panel]: a.url } : {}) }
      : { ...state, shown: without(state.shown), hidden: [...without(state.hidden), a.panel] };
    const entry = allowedEntries.value.find((e) => e.key === a.panel);
    if (a.action === "show" && entry && a.session === store.selectedId) showForAgent(entry.key, entry.label);
  });
}
