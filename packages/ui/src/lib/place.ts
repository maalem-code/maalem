/**
 * Where the person was, kept so that a reload (a new build, a phone that closed the app to free memory) brings them back
 * there instead of to the first page. A tab's own place wins over the last one used anywhere, as for the workspace.
 */
export interface Place {
  session?: string;
  view?: { kind: string; id?: string; key?: string };
  /** Phone layout: a session was open full screen. */
  detail?: boolean;
}

const KEY = "maalem.place";
/** The pages that can be opened again from what is kept; the others need what only the moment had. */
const KEPT = new Set(["session", "task", "workspace", "settings", "usage", "help", "ext"]);
type Store = Pick<Storage, "getItem" | "setItem">;

export function readPlace(tab: Store, device: Store): Place {
  try {
    const p = JSON.parse(tab.getItem(KEY) ?? device.getItem(KEY) ?? "{}") as Place;
    return { ...p, view: p.view && KEPT.has(p.view.kind) ? p.view : undefined };
  } catch {
    return {};
  }
}

export function writePlace(p: Place, tab: Store, device: Store): void {
  const text = JSON.stringify({ ...p, view: p.view && KEPT.has(p.view.kind) ? p.view : undefined });
  tab.setItem(KEY, text);
  device.setItem(KEY, text);
}
