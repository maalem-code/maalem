import { ref, watch } from "vue";

/** Sidebar blocks the reader folds; remembered across visits. */
function remembered(key: string, fallback: boolean) {
  const r = ref((localStorage.getItem(key) ?? (fallback ? "1" : "0")) !== "0");
  watch(r, (v) => localStorage.setItem(key, v ? "1" : "0"));
  return r;
}
export const reposOpen = remembered("maalem.repos.open", true);
/** The left bar: docked, or hidden (it then slides over the page when the mouse touches the left edge). */
export const sidebarOpen = remembered("maalem.sidebar.open", true);
export const sessionsOpen = remembered("maalem.sessions.open", true);
