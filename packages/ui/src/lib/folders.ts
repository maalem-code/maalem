import { ref, type Ref } from "vue";

/** The order a person gave to the folders of a workspace (the ones that matter most first), remembered in this browser. */
const orders = new Map<string, Ref<string[]>>();
const key = (ws: string) => `maalem.folders.${ws}`;
export function folderOrder(ws: string): Ref<string[]> {
  let o = orders.get(ws);
  if (!o) {
    let saved: unknown;
    try { saved = JSON.parse(localStorage.getItem(key(ws)) ?? "[]"); } catch { /* start over */ }
    orders.set(ws, (o = ref(Array.isArray(saved) ? saved.filter((x) => typeof x === "string") : [])));
  }
  return o;
}
/** The ones placed by hand first, in that order; the others keep theirs, after. */
export function byOrder<T extends { id: string }>(list: T[], order: string[]): T[] {
  const at = (x: T) => { const i = order.indexOf(x.id); return i < 0 ? order.length + list.indexOf(x) : i; };
  return [...list].sort((a, b) => at(a) - at(b));
}
export function moved(ids: string[], id: string, by: number): string[] {
  const from = ids.indexOf(id);
  const to = from + by;
  if (from < 0 || to < 0 || to >= ids.length) return ids;
  const next = ids.filter((x) => x !== id);
  next.splice(to, 0, id);
  return next;
}
/** The whole order once `id` moved among the folders shown (`ids`): the ones that are not on screen keep their place. */
export function reordered(order: string[], ids: string[], id: string, by: number): string[] {
  const next = moved(ids, id, by);
  let i = 0;
  return [...order, ...ids.filter((x) => !order.includes(x))].map((x) => (ids.includes(x) ? next[i++]! : x));
}
export function moveFolder(ws: string, ids: string[], id: string, by: number) {
  const o = folderOrder(ws);
  o.value = reordered(o.value, ids, id, by);
  localStorage.setItem(key(ws), JSON.stringify(o.value));
}
