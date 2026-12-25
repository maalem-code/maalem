/**
 * What Maalem adds to the catalogues, for the icon and the colours alike. A type that Material Icon Theme (icons) and Linguist (languages)
 * both miss gets a line here; one that only lacks colours goes in `CHOSEN` (`languages.ts`). Everything else comes with their updates.
 */

/** Endings that say how a file is used, not what is in it: "values.yaml.tmpl" is YAML, "config.json.example" JSON. */
const WRAPPERS = /^(.+)\.(tmpl|tpl|tftpl|gotmpl|example|sample|dist|orig|bak|tmp|local)$/;

/** An extension (or a whole name) to treat as another one. */
const SAME_AS = new Map(Object.entries({
  alloy: "hcl", // Grafana Alloy
  tmpl: "gotmpl",
  long: "txt",
  example: "txt",
}));

/** The name to look a file up by, in lower case: its own, or the one of what it holds. */
export function readAs(nameOrPath: string): string {
  const name = nameOrPath.split(/[\\/]/).pop()!.toLowerCase();
  const dot = name.lastIndexOf(".");
  const same = SAME_AS.get(name.slice(dot + 1));
  const inner = WRAPPERS.exec(name)?.[1];
  if (inner?.includes(".")) return readAs(inner);
  return same ? `${name.slice(0, dot + 1)}${same}` : name;
}

/** "a.d.ts" -> "d.ts", "ts": the longest known ending wins. */
export function endings(name: string): string[] {
  const parts = name.split(".");
  return parts.slice(1).map((_, i) => parts.slice(i + 1).join("."));
}
