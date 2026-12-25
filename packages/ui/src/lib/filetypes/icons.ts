// The icons of Material Icon Theme (MIT). Half a megabyte: imported on demand, by `lib/fileicon.ts` only.
import { file, fileExtensions, fileNames, iconDefinitions, languageIds } from "material-icon-theme/dist/material-icons.json";
import { endings, readAs } from "./own";

const svgs = import.meta.glob<string>(["../../../node_modules/material-icon-theme/icons/*.svg", "!**/folder*.svg"], { query: "?raw", import: "default", eager: true });
const byFile = new Map(Object.entries(svgs).map(([p, svg]) => [p.split("/").pop()!, svg]));
const lower = (o: Record<string, string>) => new Map(Object.entries(o).map(([k, v]) => [k.toLowerCase(), v]));
const [names, extensions, languages] = [lower(fileNames), lower(fileExtensions), lower(languageIds)];
const definitions = iconDefinitions as Record<string, { iconPath: string } | undefined>;

/** The theme's name for a file's icon; its plain page when it knows nothing about it. */
export function iconName(path: string): string {
  const name = readAs(path);
  const known = names.get(name);
  if (known) return known;
  const ends = endings(name);
  // an editor gives the theme its own language for the rest, whose name is often the extension
  for (const m of [extensions, languages]) for (const e of ends) if (m.has(e)) return m.get(e)!;
  return file;
}

const urls = new Map<string, string>();
/** As an address for an <img>: drawn inline, two icons with the same inner ids would borrow each other's colours. */
export function iconUrl(path: string): string {
  const icon = iconName(path);
  let url = urls.get(icon);
  if (!url) {
    const svg = byFile.get(definitions[icon]?.iconPath.split("/").pop() ?? "") ?? byFile.get("file.svg") ?? "";
    urls.set(icon, (url = `data:image/svg+xml,${encodeURIComponent(svg)}`));
  }
  return url;
}
