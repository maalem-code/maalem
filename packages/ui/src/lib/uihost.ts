/** Reading a UI build's index.html: which script is its main one (the build's identity) and which files the page needs before it can start. */

export const mainScript = (html: string): string | undefined => /<script[^>]*type="module"[^>]*src="([^"]+)"/.exec(html)?.[1];

/** The same-origin files an index.html loads at start: its scripts, stylesheets, preloaded modules and icons (absolute paths only). */
export function startFiles(html: string): string[] {
  const out = new Set<string>();
  for (const tag of html.match(/<(script|link)\b[^>]*>/gi) ?? []) {
    const isLink = /^<link/i.test(tag);
    if (isLink && !/\brel="(stylesheet|modulepreload|icon|preload)"/i.test(tag)) continue;
    const ref = new RegExp(`\\b${isLink ? "href" : "src"}="([^"]+)"`, "i").exec(tag)?.[1];
    if (ref?.startsWith("/") && !ref.startsWith("//")) out.add(ref);
  }
  return [...out];
}
