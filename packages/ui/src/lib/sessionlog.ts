import { markRaw, reactive } from "vue";
import type { SessionEvent } from "@maalem/protocol";

/**
 * What the page knows of each session's event log: the events themselves, the last seq seen per session (the cursor sent in `hello`
 * so a reconnect replays only what was missed), and when the last turn ended. A single event or a whole replay can arrive more than
 * once (live and replay overlap after a reconnect): anything at or below the cursor is ignored.
 */
export function createSessionLog() {
  const events = reactive<Record<string, SessionEvent[]>>({});
  const lastTurnEnd = reactive<Record<string, number>>({});
  /** Plain (not reactive): only sent to the daemon. */
  const cursors: Record<string, number> = {};
  /** A first load still on its way, by session: a long log comes in several messages. */
  const incoming = reactive<Record<string, { got: number; total: number }>>({});

  /** One live event. Returns whether it was new. */
  function add(session: string, ev: SessionEvent): boolean {
    const list = (events[session] ??= []);
    if (ev.seq <= (cursors[session] ?? 0)) return false;
    list.push(markRaw(ev)); // an event never changes: watching the inside of each one only costs time
    cursors[session] = ev.seq;
    if (ev.kind === "turn_end") lastTurnEnd[session] = ev.ts;
    return true;
  }

  /** One message of a replay: one reactive update instead of one per event. `left` events follow it. Returns how many were new. */
  function replay(session: string, list: SessionEvent[], left = 0): number {
    // Only a session the page had nothing of is "loading": catching up after a reconnect keeps what is on screen.
    const loading = incoming[session] ?? (events[session] ? undefined : { got: 0, total: 0 });
    if (left > 0 && loading) {
      const got = loading.got + list.length;
      incoming[session] = { got, total: got + left };
    } else delete incoming[session];
    const fresh = list.filter((e) => e.seq > (cursors[session] ?? 0));
    if (!fresh.length) return 0;
    const all = (events[session] ??= []);
    for (const e of fresh) all.push(markRaw(e)); // one by one: too many arguments for one call in a very long session
    cursors[session] = fresh[fresh.length - 1]!.seq;
    const end = [...fresh].reverse().find((e) => e.kind === "turn_end");
    if (end) lastTurnEnd[session] = end.ts;
    return fresh.length;
  }

  return { events, lastTurnEnd, cursors, incoming, add, replay };
}
