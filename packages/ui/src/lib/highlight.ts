import { createHighlighterCore, type HighlighterCore, type ThemedToken } from "shiki/core";
import { createOnigurumaEngine } from "shiki/engine/oniguruma";
import type { DiffFile } from "./diff";
import { hunkStart, matches } from "./diffrows";
import { splitHunks } from "./diff";

export type { ThemedToken };
export const THEME = "github-dark-default";

// Every language there is a grammar for (`filetypes/languages.ts`); the list, then each grammar, are loaded on demand.
const catalogue = () => import("./filetypes/languages");

let instance: Promise<HighlighterCore> | undefined;
const loading = new Map<string, Promise<void>>();

function highlighter(): Promise<HighlighterCore> {
  return (instance ??= createHighlighterCore({
    themes: [import("shiki/themes/github-dark-default.mjs")],
    langs: [],
    // the engine the grammars are written for: run by JavaScript's, some of their expressions freeze the page for half a minute on one line
    engine: createOnigurumaEngine(import("shiki/wasm")),
  }));
}

async function ensureLang(h: HighlighterCore, lang: string): Promise<void> {
  if (h.getLoadedLanguages().includes(lang)) return;
  let p = loading.get(lang);
  if (!p) {
    const { grammarOf } = await catalogue();
    p = loading.get(lang) ?? h.loadLanguage(grammarOf(lang)!() as never).finally(() => loading.delete(lang));
    loading.set(lang, p);
  }
  await p;
}

const MAX_CHARS = 300_000; // keep the main thread responsive on huge files

/** The highlighter, ready for the language of `name`: a file (`src/app.vue`) or a name written after ``` (`ts`). */
async function ready(name: string | undefined | null): Promise<{ h: HighlighterCore; lang: string } | null> {
  const lang = name ? (await catalogue()).languageOf(name) : null;
  if (!lang) return null;
  const h = await highlighter();
  await ensureLang(h, lang);
  return { h, lang };
}

/** Tokens per line, or null when the language of `name` (see `ready`) is unknown / the text is too big. Never throws. */
export async function tokenize(code: string, name: string | undefined | null): Promise<ThemedToken[][] | null> {
  if (code.length > MAX_CHARS) return null;
  try {
    const r = await ready(name);
    return r && r.h.codeToTokensBase(code, { lang: r.lang as never, theme: THEME });
  } catch {
    return null;
  }
}

/** Highlighted HTML for a fenced code block (Shiki escapes the code itself), or null. */
export async function highlightHtml(code: string, name: string | undefined | null): Promise<string | null> {
  if (code.length > MAX_CHARS) return null;
  try {
    const r = await ready(name);
    return r && r.h.codeToHtml(code, { lang: r.lang, theme: THEME });
  } catch {
    return null;
  }
}

/** A Vue file reads as plain text outside its sections: the opening tag that a piece cut out of one lacks, guessed from what it holds. */
export function vueSection(lines: string[]): string {
  const tag = lines.map((l) => /^<(\/?)(script|template|style)\b/.exec(l)).find(Boolean);
  const open = (name: string) => (name === "script" ? '<script setup lang="ts">' : name === "style" ? "<style>" : "<template>");
  if (tag) return tag[1] ? open(tag[2]!) : ""; // closed first: it began above
  const filled = lines.map((l) => l.trim()).filter(Boolean);
  const share = (re: RegExp) => filled.filter((l) => re.test(l)).length / (filled.length || 1);
  if (share(/^<\/?[a-z]|^[:@#]?[\w.:-]+="|\/?>$|^\{\{/i) >= 0.4) return open("template");
  if (share(/^[\w-]+:\s[^{]*;$|^[.#&@:][\w-].*\{$|^\}$/) >= 0.7) return open("style");
  return open("script");
}

/** Tokens of a piece of a file, without what surrounds it. */
async function tokenizePiece(lines: string[], path: string) {
  const open = /\.vue$/i.test(path) ? vueSection(lines) : "";
  const tok = await tokenize([...(open ? [open] : []), ...lines].join("\n"), path);
  return open ? tok?.slice(1) : tok;
}

const MAX_WHOLE = 150_000; // read twice, before and after, for each changed file

/** The file before and after the change, and where the diff's removed lines are in the former. */
function sides(file: DiffFile, now: string[]) {
  const before: string[] = [];
  const at = new Map<number, number>();
  let next = 1; // first line of the new file not passed yet
  const upTo = (n: number) => { for (; next < n; next++) before.push(now[next - 1] ?? ""); };
  file.lines.forEach((l, i) => {
    if (l.type === "hunk") upTo(hunkStart(l.text) ?? next);
    else if (l.type === "del") { at.set(i, before.length); before.push(l.text); }
    else if (l.type === "add") next = l.newNo! + 1;
    else if (l.type === "ctx") upTo(l.newNo! + 1);
  });
  upTo(now.length + 1);
  return { before, at };
}

/**
 * Tokens aligned with `file.lines` (null for hunk headers, meta lines or unknown languages).
 * With `content` (the file as it is now) both sides are coloured whole, so a line in the middle of a comment, a template string or a
 * Vue section is what it is. Without it, or when it no longer matches, each hunk is read as two small documents (old side, new side).
 */
export async function highlightDiffFile(file: DiffFile, content?: string): Promise<(ThemedToken[] | null)[]> {
  const out: (ThemedToken[] | null)[] = file.lines.map(() => null);
  if (content && content.length <= MAX_WHOLE) {
    const now = content.split(/\r?\n/);
    if (matches(file, now)) {
      const { before, at } = sides(file, now);
      const newTok = await tokenize(now.join("\n"), file.path);
      const oldTok = at.size ? await tokenize(before.join("\n"), file.path) : null;
      if (newTok) return file.lines.map((l, i) => (l.type === "del" ? oldTok?.[at.get(i)!] : l.newNo !== undefined ? newTok[l.newNo - 1] : null) ?? null);
    }
  }
  for (const hunk of splitHunks(file.lines)) {
    const oldIdx = hunk.filter((i) => file.lines[i]!.type === "ctx" || file.lines[i]!.type === "del");
    const newIdx = hunk.filter((i) => file.lines[i]!.type === "ctx" || file.lines[i]!.type === "add");
    const [oldTok, newTok] = await Promise.all([oldIdx, newIdx].map((idx) => tokenizePiece(idx.map((i) => file.lines[i]!.text), file.path)));
    // new side first so context lines use it; deletions take the old side
    newIdx.forEach((lineIndex, k) => (out[lineIndex] = newTok?.[k] ?? null));
    oldIdx.forEach((lineIndex, k) => {
      if (file.lines[lineIndex]!.type === "del") out[lineIndex] = oldTok?.[k] ?? null;
    });
  }
  return out;
}
