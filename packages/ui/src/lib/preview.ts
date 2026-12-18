import { computed, ref, watch } from "vue";
import { previewTabs } from "@/extensions/host";

/** The sub-views of the Aperçu: the core ones, then whatever extensions contribute. Chosen in the left panel, shown by PreviewView. */
export const previewSub = ref<string>("services");
export const previewEntries = computed<{ key: string; label: string }[]>(() => [
  { key: "services", label: "Services" },
  { key: "web", label: "Web" },
  { key: "api", label: "API" },
  ...previewTabs.value.map((t) => ({ key: `ext:${t.ext}:${t.id}`, label: t.label })),
]);
// an extension that gets disabled while its entry is the open one
watch(previewEntries, (list) => {
  if (!list.some((e) => e.key === previewSub.value)) previewSub.value = "services";
});
