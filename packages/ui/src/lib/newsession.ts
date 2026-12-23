import { reactive, ref } from "vue";
import { activePanel } from "@/lib/activity";
import { isMobile, mobileDetail } from "@/lib/mobile";

/** The session menu (a popover of the left bar) and the form inside it, opened from several places. */
export const sessionMenuOpen = ref(false);
export const newSessionOpen = ref(false);
export function askNewSession() {
  sessionMenuOpen.value = !isMobile.value;
  newSessionOpen.value = true;
  if (!isMobile.value) return;
  mobileDetail.value = false; // on a phone the list is a page of its own
  activePanel.value = "sessions";
}

/** First prompts being written, by task ("" = none): closing the menu does not lose them. */
export const drafts = reactive<Record<string, string>>({});
