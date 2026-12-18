import { ref } from "vue";

/**
 * Phone layout (viewport under 768 px): the app shows one thing at a time instead of side-by-side panels.
 * Either a list page (sessions, files, tasks, an extension's panel) with a bottom bar, or one session full screen.
 */
const mq = typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia("(max-width: 767px)") : null;
export const isMobile = ref(mq?.matches ?? false);
mq?.addEventListener("change", (e) => (isMobile.value = e.matches));

/** A session is open full screen (otherwise the list pages are shown). */
export const mobileDetail = ref(false);
/** The "more" sheet of the bottom bar. */
export const mobileMore = ref(false);
