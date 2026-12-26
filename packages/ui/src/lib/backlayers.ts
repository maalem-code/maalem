import { menu, closeMenu } from "@/lib/contextmenu";
import { activePanel } from "@/lib/activity";
import { useBackButton, useBackLayer } from "@/lib/backstack";
import { lightbox } from "@/lib/lightbox";
import { isMobile, mobileDetail, mobileMore } from "@/lib/mobile";
import { shownPanel } from "@/lib/sessionviews";
import { useEditor } from "@/stores/editor";
import { useMaalem } from "@/stores/maalem";

/** What "back" closes on a phone, from the list of sessions (nothing left: the app is left) to what lies on top. */
export function useAppBackLayers(): void {
  const store = useMaalem();
  const editor = useEditor();
  const session = () => store.view.kind === "session";
  // another list of the bottom bar (files, tasks, an extension) goes back to the sessions
  useBackLayer({ order: 1, open: () => activePanel.value !== "sessions", close: () => (activePanel.value = "sessions") });
  useBackLayer({ order: 2, open: () => mobileDetail.value, close: () => (mobileDetail.value = false) });
  // Review, a preview or a file goes back to the conversation
  useBackLayer({ order: 3, open: () => mobileDetail.value && session() && shownPanel() !== "transcript", close: () => editor.openPanel("transcript") });
  useBackLayer({ order: 4, open: () => !session(), close: () => (store.view = { kind: "session" }) });
  useBackLayer({ order: 10, open: () => mobileMore.value, close: () => (mobileMore.value = false) });
  useBackLayer({ order: 30, open: () => !!menu.value, close: closeMenu });
  useBackLayer({ order: 40, open: () => !!lightbox.value, close: () => (lightbox.value = null) });
  useBackButton(() => isMobile.value && store.auth === "ready");
}
