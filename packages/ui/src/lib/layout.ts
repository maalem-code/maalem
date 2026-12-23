import { ref, watch } from "vue";

/** Sidebar blocks the reader folds; remembered across visits. */
function remembered(key: string, fallback: boolean) {
  const r = ref((localStorage.getItem(key) ?? (fallback ? "1" : "0")) !== "0");
  watch(r, (v) => localStorage.setItem(key, v ? "1" : "0"));
  return r;
}
export const reposOpen = remembered("maalem.repos.open", true);
/** The parts of the side panel: one is open at a time, or none ("") when the person folds it; the others are their title. */
export type PanelPart = "repos" | "sessions" | "files";
const storedPart = localStorage.getItem("maalem.panel.part");
export const panelPart = ref<PanelPart | "">(storedPart === "repos" || storedPart === "files" || storedPart === "" ? storedPart : "sessions");
watch(panelPart, (v) => localStorage.setItem("maalem.panel.part", v));
/** The left bar: docked, or hidden (it then slides over the page when the mouse touches the left edge). */
export const sidebarOpen = remembered("maalem.sidebar.open", true);
/** The side panel (sessions and their files, tasks) goes with a session, here or outside, or a task: the other pages take the whole width. */
export const panelFits = (view: string) => view === "session" || view === "task" || view === "external";
export const sessionsOpen = remembered("maalem.sessions.open", true);
