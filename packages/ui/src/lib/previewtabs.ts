/** Setting `preview.tabs` (workspace scope): the keys this workspace shows, comma-separated; empty = all. */
export const enabledPreviewKeys = (setting: string | undefined, all: string[]): string[] => {
  const wanted = (setting ?? "").split(",").map((k) => k.trim()).filter(Boolean);
  if (!wanted.length) return all;
  const kept = all.filter((k) => wanted.includes(k));
  return kept.length ? kept : all; // a list naming nothing that exists never hides everything
};
