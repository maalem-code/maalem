import type { TranscriptItem } from "./transcript";

const IMAGE = /\.(png|jpe?g|gif|webp|bmp|avif|svg)$/i;
const DOCUMENT = /\.(pdf|html?|md|markdown)$/i;

export function viewableFiles(changed: Record<string, "A" | "M">): { path: string; image: boolean }[] {
  return Object.keys(changed)
    .filter((p) => IMAGE.test(p) || DOCUMENT.test(p))
    .sort()
    .map((path) => ({ path, image: IMAGE.test(path) }));
}

/** The tool calls (subagents' included) that returned pictures, oldest first. */
export function imageCalls(items: readonly TranscriptItem[]): { id: string; label: string }[] {
  return items.flatMap((i) => {
    if (i.kind !== "tool") return [];
    const own = i.images && i.id ? [{ id: i.id, label: i.path ?? i.title }] : [];
    return [...own, ...imageCalls(i.children)];
  });
}
