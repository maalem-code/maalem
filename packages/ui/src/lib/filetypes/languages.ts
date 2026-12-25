// Which language a file is in: names and extensions from Linguist (GitHub's catalogue), grammars from Shiki. Imported on demand, by `lib/highlight.ts` only.
import * as linguist from "linguist-languages";
import { bundledLanguagesInfo, type LanguageRegistration } from "shiki";
import { endings, readAs } from "./own";

type Grammar = () => Promise<unknown>;

/** Grammars Shiki does not have. A new one: its file in `grammars/`, a line here, its origin in `grammars/README.md`. */
const OWN_GRAMMARS: Record<string, Grammar> = {
  caddyfile: async () => [{ ...(await import("./grammars/caddyfile.tmLanguage.json")).default, name: "caddyfile", embeddedLangs: [] } as unknown as LanguageRegistration],
};
/** Where several languages share an extension, or the catalogue has none for it. */
const CHOSEN: Record<string, string> = {
  h: "c", hh: "cpp", m: "objective-c", mm: "objective-cpp", inc: "php", pp: "puppet", pm: "perl", t: "perl", frag: "glsl", spec: "python", mod: "go", work: "go",
  gradle: "groovy", svg: "xml", plist: "xml", lock: "jsonc", resolved: "json",
  conf: "ini", cfg: "ini", pro: "ini", xcconfig: "ini", editorconfig: "ini", gitignore: "ini", dockerignore: "ini", prettierignore: "ini", npmignore: "ini",
};

const grammars = new Map<string, Grammar>(Object.entries(OWN_GRAMMARS));
const byName = new Map<string, string>(); // a language's names, as written after ``` in a message
const byExtension = new Map<string, string>();
const byFile = new Map<string, string>();
const first = (m: Map<string, string>, key: string, id: string) => { if (!m.has(key)) m.set(key, id); };

for (const id of grammars.keys()) byName.set(id, id);
for (const l of bundledLanguagesInfo) {
  grammars.set(l.id, l.import as Grammar);
  byName.set(l.id, l.id);
}
for (const l of bundledLanguagesInfo) for (const n of [l.name, ...(l.aliases ?? [])]) first(byName, n.toLowerCase(), l.id);

const known = (Object.values(linguist) as { name: string; aliases?: string[]; extensions?: string[]; filenames?: string[] }[]).flatMap((l) => {
  const names = [l.name, l.name.replace(/ /g, "-"), ...(l.aliases ?? [])].map((n) => n.toLowerCase());
  const id = names.map((n) => byName.get(n)).find(Boolean);
  if (!id) return [];
  for (const n of names) first(byName, n, id);
  return [{ id, files: l.filenames ?? [], extensions: (l.extensions ?? []).map((e) => e.slice(1).toLowerCase()) }];
});
for (const [e, id] of Object.entries(CHOSEN)) byExtension.set(e, id);
for (const l of known) for (const f of l.files) first(byFile, f.toLowerCase(), l.id);
// an extension that is a language's own name, then the language it is the main extension of, then any that uses it
for (const l of known) for (const e of l.extensions) if (byName.has(e)) first(byExtension, e, byName.get(e)!);
for (const l of known) if (l.extensions[0]) first(byExtension, l.extensions[0], l.id);
for (const l of known) for (const e of l.extensions) first(byExtension, e, l.id);

/** The grammar for a file (`src/app.vue`) or a name written after ``` (`ts`); null when there is none. */
export function languageOf(nameOrPath: string): string | null {
  const name = readAs(nameOrPath);
  const file = byFile.get(name);
  if (file) return file;
  for (const e of endings(name)) {
    const id = byExtension.get(e) ?? byName.get(e);
    if (id) return id;
  }
  // "Dockerfile.dev", ".env.local", or a bare name
  const start = name.replace(/^\./, "").split(".")[0]!;
  return byFile.get(start) ?? (name.startsWith(".") || !name.includes(".") ? (byName.get(start) ?? byExtension.get(start)) : /file$/.test(start) ? byName.get(start) : undefined) ?? null;
}

export const grammarOf = (id: string): Grammar | undefined => grammars.get(id);
