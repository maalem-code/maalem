import { reactive, ref } from "vue";
import { activePanel } from "@/lib/activity";
import { panelPart, sidebarOpen } from "@/lib/layout";
import { isMobile, mobileDetail } from "@/lib/mobile";

/** The form for a new session, in the list of sessions; opened from several places. */
export const newSessionOpen = ref(false);
/** Shows the list of sessions: the side panel, or its own page on a phone. */
export function showSessions() {
  if (isMobile.value) {
    mobileDetail.value = false;
    activePanel.value = "sessions";
    return;
  }
  activePanel.value = "explorer";
  panelPart.value = "sessions";
  sidebarOpen.value = true;
}
export function askNewSession() {
  showSessions();
  newSessionOpen.value = true;
}

/** First prompts being written, by task ("" = none): closing the form does not lose them. */
export const drafts = reactive<Record<string, string>>({});
