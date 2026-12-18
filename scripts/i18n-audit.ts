// Lists the French text still written in the code instead of in `packages/ui/src/i18n/fr.ts`, per file.
// A heuristic, not a parser: it strips comments, then looks at template text, attribute values and string literals that
// contain an accented letter or common French words. Good enough to measure the remaining work and to see it fall.
// usage: bun scripts/i18n-audit.ts [--files]   (--files lists every file; default: the 25 largest)
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const ROOTS = ["packages/ui/src", "extensions", "packages/protocol/src"];
const SKIP = [/node_modules/, /\/dist\//, /\.test\.ts$/, /\/i18n\//, /\/public\//];
const ACCENT = /[àâäçéèêëîïôöûùüÿœÀÂÇÉÈÊËÎÔÛÙ]/;
const WORDS = /(^|[\s'’(])(le|la|les|des|une|pour|vous|votre|est|pas|sur|avec|dans|et|ou|du|de|aux|ce|cette|ne|n'|qui|que|aucun|aucune|nouveau|nouvelle|ajouter|supprimer|ouvrir|fermer|retirer|choisir|session|sessions|tâche|dépôt)([\s'’.,:;!?)]|$)/i;

function* walk(dir: string): Generator<string> {
  for (const n of readdirSync(dir)) {
    const p = path.join(dir, n);
    if (SKIP.some((r) => r.test(p))) continue;
    if (statSync(p).isDirectory()) yield* walk(p);
    else if (/\.(vue|ts)$/.test(n)) yield p;
  }
}
const strip = (s: string) => s.replace(/<!--[\s\S]*?-->/g, "").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
const looksFrench = (t: string) => {
  const x = t.trim();
  return x.length >= 3 && /[A-Za-zÀ-ÿ]/.test(x) && (ACCENT.test(x) || (WORDS.test(x) && x.split(/\s+/).length >= 2));
};

function found(file: string): string[] {
  const src = strip(readFileSync(file, "utf8"));
  const out: string[] = [];
  if (file.endsWith(".vue")) {
    const tpl = /<template[^>]*>([\s\S]*)<\/template>/.exec(src)?.[1] ?? "";
    for (const m of tpl.matchAll(/>([^<>{}]+)</g)) if (looksFrench(m[1]!)) out.push(m[1]!.trim());
    for (const m of tpl.matchAll(/\s(?:title|placeholder|aria-label|label|alt)="([^"]+)"/g)) if (looksFrench(m[1]!)) out.push(m[1]!);
    for (const m of tpl.matchAll(/\{\{\s*"([^"]+)"\s*\}\}/g)) if (looksFrench(m[1]!)) out.push(m[1]!);
  }
  const script = file.endsWith(".vue") ? (/<script[^>]*>([\s\S]*?)<\/script>/.exec(src)?.[1] ?? "") : src;
  for (const m of script.matchAll(/"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|`((?:[^`\\]|\\.)*)`/g)) {
    const t = m[1] ?? m[2] ?? m[3] ?? "";
    if (looksFrench(t)) out.push(t.trim());
  }
  return out;
}

const per: { file: string; n: number; sample: string }[] = [];
for (const root of ROOTS) for (const f of walk(root)) {
  const hits = found(f);
  if (hits.length) per.push({ file: f, n: hits.length, sample: hits[0]!.slice(0, 60) });
}
per.sort((a, b) => b.n - a.n);
const total = per.reduce((n, x) => n + x.n, 0);
const shown = process.argv.includes("--files") ? per : per.slice(0, 25);
for (const x of shown) console.log(`${String(x.n).padStart(4)}  ${x.file}   “${x.sample}”`);
console.log(`\n${total} French strings in ${per.length} files (messages already in fr.ts are not counted).`);
