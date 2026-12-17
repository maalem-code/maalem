import { createHighlighterCore, type HighlighterCore, type ThemedToken } from "shiki/core";
import { createJavaScriptRegexEngine } from "shiki/engine/javascript";
import type { DiffFile } from "./diff";
import { splitHunks } from "./diff";

export type { ThemedToken };
export const THEME = "github-dark-default";

/** Curated language set, each loaded on demand (one chunk per language in the build). */
const LOADERS: Record<string, () => Promise<unknown>> = {
  typescript: () => import("shiki/langs/typescript.mjs"),
  tsx: () => import("shiki/langs/tsx.mjs"),
  javascript: () => import("shiki/langs/javascript.mjs"),
  jsx: () => import("shiki/langs/jsx.mjs"),
  json: () => import("shiki/langs/json.mjs"),
  jsonc: () => import("shiki/langs/jsonc.mjs"),
  yaml: () => import("shiki/langs/yaml.mjs"),
  toml: () => import("shiki/langs/toml.mjs"),
  markdown: () => import("shiki/langs/markdown.mjs"),
  html: () => import("shiki/langs/html.mjs"),
  css: () => import("shiki/langs/css.mjs"),
  scss: () => import("shiki/langs/scss.mjs"),
  vue: () => import("shiki/langs/vue.mjs"),
  shellscript: () => import("shiki/langs/shellscript.mjs"),
  python: () => import("shiki/langs/python.mjs"),
  go: () => import("shiki/langs/go.mjs"),
  rust: () => import("shiki/langs/rust.mjs"),
  java: () => import("shiki/langs/java.mjs"),
  kotlin: () => import("shiki/langs/kotlin.mjs"),
  swift: () => import("shiki/langs/swift.mjs"),
  sql: () => import("shiki/langs/sql.mjs"),
  xml: () => import("shiki/langs/xml.mjs"),
  graphql: () => import("shiki/langs/graphql.mjs"),
  php: () => import("shiki/langs/php.mjs"),
  ruby: () => import("shiki/langs/ruby.mjs"),
  c: () => import("shiki/langs/c.mjs"),
  cpp: () => import("shiki/langs/cpp.mjs"),
  csharp: () => import("shiki/langs/csharp.mjs"),
  ini: () => import("shiki/langs/ini.mjs"),
  dockerfile: () => import("shiki/langs/dockerfile.mjs"),
  make: () => import("shiki/langs/make.mjs"),
  diff: () => import("shiki/langs/diff.mjs"),
};

/** File extension / fence name -> Shiki language id. */
const ALIASES: Record<string, string> = {
  ts: "typescript", mts: "typescript", cts: "typescript", typescript: "typescript",
  tsx: "tsx", js: "javascript", mjs: "javascript", cjs: "javascript", javascript: "javascript", node: "javascript",
  jsx: "jsx", json: "json", jsonc: "jsonc", json5: "jsonc", yml: "yaml", yaml: "yaml", toml: "toml",
  md: "markdown", markdown: "markdown", html: "html", htm: "html", css: "css", scss: "scss", vue: "vue",
  sh: "shellscript", bash: "shellscript", zsh: "shellscript", shell: "shellscript", shellscript: "shellscript", console: "shellscript",
  py: "python", python: "python", go: "go", golang: "go", rs: "rust", rust: "rust", java: "java",
  kt: "kotlin", kts: "kotlin", kotlin: "kotlin", swift: "swift", sql: "sql", xml: "xml", svg: "xml",
  graphql: "graphql", gql: "graphql", php: "php", rb: "ruby", ruby: "ruby", c: "c", h: "c",
  cpp: "cpp", cc: "cpp", cxx: "cpp", hpp: "cpp", "c++": "cpp", cs: "csharp", csharp: "csharp",
  ini: "ini", env: "ini", dockerfile: "dockerfile", makefile: "make", make: "make", mk: "make", diff: "diff", patch: "diff",
};

/** Language id for a fence name (`ts`) or a file path (`src/app.vue`); null when unknown. */
export function resolveLang(nameOrPath: string | undefined | null): string | null {
  if (!nameOrPath) return null;
  const base = nameOrPath.split("/").pop()!.toLowerCase();
  const ext = base.includes(".") ? base.split(".").pop()! : base; // "Dockerfile" -> "dockerfile"
  const id = ALIASES[base] ?? ALIASES[ext] ?? null;
  return id && LOADERS[id] ? id : null;
}

let instance: Promise<HighlighterCore> | undefined;
const loading = new Map<string, Promise<void>>();

function highlighter(): Promise<HighlighterCore> {
  return (instance ??= createHighlighterCore({
    themes: [import("shiki/themes/github-dark-default.mjs")],
    langs: [],
    engine: createJavaScriptRegexEngine(),
  }));
}

async function ensureLang(h: HighlighterCore, lang: string): Promise<void> {
  if (h.getLoadedLanguages().includes(lang)) return;
  let p = loading.get(lang);
  if (!p) {
    p = h.loadLanguage(LOADERS[lang]!() as never).finally(() => loading.delete(lang));
    loading.set(lang, p);
  }
  await p;
}

const MAX_CHARS = 300_000; // keep the main thread responsive on huge files

/** Tokens per line, or null when the language is unknown / the text is too big. Never throws. */
export async function tokenize(code: string, lang: string | null): Promise<ThemedToken[][] | null> {
  if (!lang || !LOADERS[lang] || code.length > MAX_CHARS) return null;
  try {
    const h = await highlighter();
    await ensureLang(h, lang);
    return h.codeToTokensBase(code, { lang, theme: THEME });
  } catch {
    return null;
  }
}

/** Highlighted HTML for a fenced code block (Shiki escapes the code itself), or null. */
export async function highlightHtml(code: string, lang: string | null): Promise<string | null> {
  if (!lang || !LOADERS[lang] || code.length > MAX_CHARS) return null;
  try {
    const h = await highlighter();
    await ensureLang(h, lang);
    return h.codeToHtml(code, { lang, theme: THEME });
  } catch {
    return null;
  }
}

/**
 * Tokens aligned with `file.lines` (null for hunk headers, meta lines or unknown languages).
 * Each hunk is tokenised as two small documents (old side, new side) so multi-line constructs
 * inside a hunk (comments, template strings) colour correctly.
 */
export async function highlightDiffFile(file: DiffFile): Promise<(ThemedToken[] | null)[]> {
  const out: (ThemedToken[] | null)[] = file.lines.map(() => null);
  const lang = resolveLang(file.path);
  if (!lang) return out;
  for (const hunk of splitHunks(file.lines)) {
    const oldIdx = hunk.filter((i) => file.lines[i]!.type === "ctx" || file.lines[i]!.type === "del");
    const newIdx = hunk.filter((i) => file.lines[i]!.type === "ctx" || file.lines[i]!.type === "add");
    const [oldTok, newTok] = await Promise.all([
      tokenize(oldIdx.map((i) => file.lines[i]!.text).join("\n"), lang),
      tokenize(newIdx.map((i) => file.lines[i]!.text).join("\n"), lang),
    ]);
    // new side first so context lines use it; deletions take the old side
    newIdx.forEach((lineIndex, k) => (out[lineIndex] = newTok?.[k] ?? null));
    oldIdx.forEach((lineIndex, k) => {
      if (file.lines[lineIndex]!.type === "del") out[lineIndex] = oldTok?.[k] ?? null;
    });
  }
  return out;
}
