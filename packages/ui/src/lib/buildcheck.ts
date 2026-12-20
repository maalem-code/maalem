/** Is the person in the middle of typing something a reload would lose? */
export function isTyping(doc: Pick<Document, "querySelectorAll"> = document): boolean {
  return [...doc.querySelectorAll("textarea, input")].some((e) => (e as HTMLInputElement).value?.trim() && (e as HTMLInputElement).type !== "hidden");
}

export type BuildVerdict = "same" | "reload" | "wait" | { incompatible: { server: number; client: number } };

/**
 * Compares this page's build with the one the daemon serves (`/api/version`). A newer build means reload, unless the person is typing
 * in a visible tab (asked again a minute later). The same build under another protocol version cannot be fixed by reloading.
 */
export function judgeBuild(o: { mine: string | null | undefined; theirs: { ui?: string; protocol?: number } | undefined; clientProtocol: number; typing: boolean; visible: boolean }): BuildVerdict {
  if (!o.mine) return "same"; // dev server: no hashed script to compare
  const t = o.theirs;
  if (t?.protocol !== undefined && t.protocol !== o.clientProtocol && t.ui === o.mine) return { incompatible: { server: t.protocol, client: o.clientProtocol } };
  if (!t?.ui || t.ui === o.mine) return "same";
  return o.typing && o.visible ? "wait" : "reload";
}

/** Whether a page told it speaks another protocol should reload now: at most once a minute, and never while typing. */
export function shouldReloadForProtocol(o: { lastReloadAt: number; now: number; typing: boolean }): boolean {
  return !o.typing && o.now - o.lastReloadAt > 60_000;
}
