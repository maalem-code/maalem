import { ref, watch } from "vue";

/** Sidebar blocks the reader folds; remembered across visits. */
function remembered(key: string, fallback: boolean) {
  const r = ref((localStorage.getItem(key) ?? (fallback ? "1" : "0")) !== "0");
  watch(r, (v) => localStorage.setItem(key, v ? "1" : "0"));
  return r;
}
export const reposOpen = remembered("maalem.repos.open", true);
export const sessionsOpen = remembered("maalem.sessions.open", true);
