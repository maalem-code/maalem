import type { AttentionItem } from "./attention";

/** What decides whether a desktop notification is shown for something that needs the person. */
export interface NotifyContext {
  /** The user setting `ui.notifications`. */
  enabled: boolean;
  /** The page has the focus. */
  focused: boolean;
  /** The session on screen. */
  selectedId: string | null;
  /** The browser can show notifications at all. */
  supported: boolean;
}

const keyOf = (i: AttentionItem) => `${i.sessionId}:${i.kind}:${i.since}:${i.ask?.id ?? ""}`; // a next question is news of its own

/**
 * Picks, from the attention inbox, the items that deserve a desktop notification now: each only once, never for what was already
 * waiting when the page connected (replayed events are not news), and not for the session the person is looking at.
 */
export function createNotifier(now: () => number = Date.now, quietMs = 4000) {
  const notified = new Set<string>();
  let after = now() + quietMs;
  return {
    /** The socket (re)connected: what arrives in the next moments is a replay. */
    quiet(): void {
      after = now() + quietMs;
    },
    pick(items: AttentionItem[], ctx: NotifyContext): AttentionItem[] {
      const live = new Set(items.map(keyOf));
      for (const k of [...notified]) if (!live.has(k)) notified.delete(k); // resolved: may be notified again if it comes back
      const out: AttentionItem[] = [];
      for (const i of items) {
        const key = keyOf(i);
        if (notified.has(key)) continue;
        notified.add(key); // remembered even when not shown, so it is not shown later when the setting changes
        if (now() < after || !ctx.enabled || !ctx.supported) continue;
        if (ctx.focused && i.sessionId === ctx.selectedId) continue;
        out.push(i);
      }
      return out;
    },
  };
}
