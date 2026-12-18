import { locale } from "@/i18n";

/** The "agent at work" line, as in Claude Code: a glyph that breathes, a verb that changes now and then, and the time spent. */
export const GLYPHS = ["·", "✢", "✳", "✶", "✻", "✽"];
/** Back and forth through the glyphs: · ✢ ✳ ✶ ✻ ✽ ✻ ✶ ✳ ✢ */
export const glyphAt = (frame: number) => {
  const n = GLYPHS.length;
  const i = frame % (2 * n - 2);
  return GLYPHS[i < n ? i : 2 * n - 2 - i]!;
};
/** The verbs shown while the agent works, one list per language (same length: the step below must stay coprime with it). */
export const VERBS_EN = ["Pondering", "Mulling", "Simmering", "Ruminating", "Concocting", "Deciphering", "Exploring", "Assembling", "Polishing", "Musing", "Tinkering", "Knitting", "Fiddling", "Brewing", "Sketching", "Dissecting"];
export const VERBS = ["Réfléchit", "Cogite", "Mijote", "Rumine", "Concocte", "Déchiffre", "Explore", "Assemble", "Peaufine", "Médite", "Fignole", "Tricote", "Bricole", "Mûrit", "Esquisse", "Décortique"];
/** Which verb at this moment: stable for a turn (seeded by its start), changing every `every` ms. */
export function verbAt(start: number, now: number, every = 4000): string {
  const verbs = locale.value === "en" ? VERBS_EN : VERBS;
  const step = Math.max(0, Math.floor((now - start) / every));
  return verbs[(Math.abs(Math.floor(start / 1000)) + step * 5) % verbs.length]!; // 5 is coprime with 16: it visits every verb before repeating
}
/** "7 s", "1 min 05 s", "1 h 02 min". */
export function elapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ${String(s % 60).padStart(2, "0")} s`;
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min`;
}
