import { computed, ref, watch } from "vue";
import { previewTabs } from "@/extensions/host";
import { enabledPreviewKeys } from "@/lib/previewtabs";
import { useMaalem } from "@/stores/maalem";

/** The sub-views of the Aperçu: the core ones, then whatever extensions contribute. Chosen in the left panel, shown by PreviewView. */
export const previewSub = ref<string>("services");
/** Every sub-view that exists, whatever the workspace shows. */
export const allPreviewEntries = computed<{ key: string; label: string }[]>(() => [
  { key: "services", label: "Services" },
  { key: "web", label: "Web" },
  { key: "api", label: "API" },
  { key: "artifacts", label: "Artifacts" },
  ...previewTabs.value.map((t) => ({ key: `ext:${t.ext}:${t.id}`, label: t.label })),
]);
// an extension that gets disabled while its entry is the open one
/** The sub-views this workspace shows (a phone app: the simulator; a web app: the web view; …). */
export const previewEntries = computed(() => {
  const keep = enabledPreviewKeys(useMaalem().setting<string>("preview.tabs"), allPreviewEntries.value.map((e) => e.key));
  return allPreviewEntries.value.filter((e) => keep.includes(e.key));
});
// an entry that gets hidden (extension disabled, workspace setting) while it is the open one
/** Called once from App's setup (the store needs pinia, which is not there when this module loads). */
export function watchPreviewEntries() {
  watch(previewEntries, (list) => {
    if (!list.some((e) => e.key === previewSub.value)) previewSub.value = list[0]?.key ?? "services";
  }, { immediate: true });
}
