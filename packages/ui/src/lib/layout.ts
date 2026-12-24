import { ref, watch } from "vue";

/** Sidebar blocks the reader folds; remembered across visits. */
function remembered(key: string, fallback: boolean) {
  const r = ref((localStorage.getItem(key) ?? (fallback ? "1" : "0")) !== "0");
  watch(r, (v) => localStorage.setItem(key, v ? "1" : "0"));
  return r;
}
/** The recovered sessions of the workspace, in the list of sessions. */
export const keptOpen = remembered("maalem.kept.open", true);
export const reposOpen = remembered("maalem.repos.open", true);
/** The parts of the side panel: one is open at a time, or none ("") when the person folds it; the others are their title. */
export type PanelPart = "repos" | "sessions" | "files";
const storedPart = localStorage.getItem("maalem.panel.part");
export const panelPart = ref<PanelPart | "">(storedPart === "repos" || storedPart === "files" || storedPart === "" ? storedPart : "sessions");
watch(panelPart, (v) => localStorage.setItem("maalem.panel.part", v));
/** Width in pixels of a column the person can widen. */
export function columnWidth(name: string, fallback: number) {
  const key = `maalem.column.${name}`;
  const width = ref(Number(localStorage.getItem(key)) || fallback);
  watch(width, (v) => localStorage.setItem(key, String(v)));
  return width;
}
/** The side panel: docked, or hidden. */
export const sidebarOpen = remembered("maalem.sidebar.open", true);
/** The side panel (sessions and their files, tasks) goes with a session, here or outside, or a task: the other pages take the whole width. */
export const panelFits = (view: string) => view === "session" || view === "task" || view === "external";
export const sessionsOpen = remembered("maalem.sessions.open", true);
