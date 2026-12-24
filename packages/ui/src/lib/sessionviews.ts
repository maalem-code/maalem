import { Eye, GitCompareArrows, Globe, Images, MessagesSquare, Monitor, Send, Server, Smartphone, SquareTerminal, type LucideIcon } from "@lucide/vue";
import { computed } from "vue";
import * as L from "@/lib/editorlayout";
import { mobileDetail } from "@/lib/mobile";
import { previewEntries, previewSub } from "@/lib/preview";
import { useEditor } from "@/stores/editor";
import { useMaalem } from "@/stores/maalem";

/** The views of the selected session, as one flat list: Transcript, Review, then the Aperçu sub-views. */
export type SessionView = { key: string; panel: L.Panel; sub?: string; label: string; icon: LucideIcon };
const SUB_ICONS: Record<string, LucideIcon> = { services: Server, web: Globe, api: Send, artifacts: Images, "ext:android:android": Smartphone, "ext:terminal:terminal": SquareTerminal, "ext:vm:vm": Monitor };
export const previewView = (e: { key: string; label: string }): SessionView => ({ key: `preview:${e.key}`, panel: "preview", sub: e.key, label: e.label, icon: SUB_ICONS[e.key] ?? Eye });
export const sessionViews = computed<SessionView[]>(() => [
  { key: "transcript", panel: "transcript", label: "Transcript", icon: MessagesSquare },
  { key: "review", panel: "review", label: "Review", icon: GitCompareArrows },
  ...previewEntries.value.map(previewView),
]);

/** Which view is on screen (null when another page or a file is). */
export function shownPanel(): L.Panel | null {
  const store = useMaalem();
  const editor = useEditor();
  const g = L.findGroup(editor.state, editor.state.focused);
  const t = g?.tabs.find((x) => x.id === g.active);
  return store.view.kind === "session" && t?.kind === "panel" ? t.panel : null;
}
export const isShown = (v: SessionView) => shownPanel() === v.panel && (v.panel !== "preview" || previewSub.value === v.sub);

export function openView(v: SessionView) {
  const store = useMaalem();
  if (!store.selectedId) return;
  useEditor().openPanel(v.panel); // also brings the session view to the front
  if (v.sub) previewSub.value = v.sub;
  mobileDetail.value = true;
}
