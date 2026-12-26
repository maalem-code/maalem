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
  /** Sessions whose older conversation was left out: it is whole from this seq on. */
  const partial = reactive<Record<string, number>>({});
  /** The older conversation on its way, by session; put in place once it is all there. */
  const older = reactive<Record<string, { got: number; total: number }>>({});
  const held: Record<string, SessionEvent[]> = {};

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
  function replay(session: string, list: SessionEvent[], left = 0, from?: number): number {
    // (a catch up after a cut has no `from`: what was left out before stays left out)
    if (from !== undefined) partial[session] = from;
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

  /** What to ask for to get the older conversation, unless there is none or it is already on its way. */
  function askEarlier(session: string): number | undefined {
    const before = partial[session];
    if (before === undefined || older[session]) return undefined;
    held[session] = [];
    older[session] = { got: 0, total: 0 };
    return before;
  }

  /** One message of the older conversation; with the last one it joins the log. */
  function earlier(session: string, list: SessionEvent[], left: number) {
    const part = held[session];
    if (!part) return; // given up on (the connection was cut)
    for (const e of list) part.push(markRaw(e));
    if (left > 0) return void (older[session] = { got: part.length, total: part.length + left });
    const bySeq = new Map((events[session] ?? []).map((e) => [e.seq, e]));
    for (const e of part) bySeq.set(e.seq, e);
    events[session] = [...bySeq.values()].sort((a, b) => a.seq - b.seq);
    delete partial[session];
    drop(session);
  }
  const drop = (session: string) => {
    delete held[session];
    delete older[session];
  };
  /** The connection was cut: what was asked will not come, and may be asked again. */
  const giveUpEarlier = () => Object.keys(held).forEach(drop);

  /** The part of the log the conversation is drawn from: without the holes left by what was not sent. */
  const conversation = (session: string): SessionEvent[] => {
    const all = events[session] ?? [];
    const from = partial[session];
    return from === undefined ? all : all.filter((e) => e.seq >= from);
  };

  return { events, lastTurnEnd, cursors, incoming, partial, older, add, replay, askEarlier, earlier, giveUpEarlier, conversation };
}
