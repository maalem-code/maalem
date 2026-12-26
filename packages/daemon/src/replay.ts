import type { SessionEvent } from "@maalem/protocol";
import { slimEvent } from "./slim.js";

/**
 * How the log a page has not seen is cut up to be sent. One message per session made the page wait without a sign of
 * progress, and a long session's one (9 MB) came close to what a WebRTC page accepts (RTC_MAX_CHUNKS): beyond it the
 * session never loaded at all.
 */
export const REPLAY_BATCH = 256 * 1024;
/** How much of the conversation a first load brings; what was said before is sent when asked (`log_earlier`). */
export const REPLAY_RECENT = 512 * 1024;

const updateOf = (ev: SessionEvent) => {
  if (ev.kind !== "update") return undefined;
  const data = ev.data as { sessionUpdate?: string; update?: { sessionUpdate?: string } } | undefined;
  return (data?.update ?? data)?.sessionUpdate;
};
const isCommandList = (ev: SessionEvent) => updateOf(ev) === "available_commands_update";

/**
 * What only shows the conversation (the bulk of a log). Everything else is read over the whole log (usage, queue, audit,
 * checks, turns…), so it is always sent.
 */
const CONTENT = new Set(["tool_call_update", "agent_message_chunk", "agent_thought_chunk"]);
const isContent = (ev: SessionEvent) => ev.kind === "agent_log" || ev.kind === "imported" || CONTENT.has(updateOf(ev) ?? "");

const isMessage = (ev: SessionEvent) => ev.kind === "user_prompt" || updateOf(ev) === "user_message_chunk";

type Sized = { ev: SessionEvent; length: number };

/**
 * Where the recent part of the conversation begins: at a message of the person when one is close enough to `budget`,
 * else at a tool call (a single turn can weigh megabytes). 0 = from the start.
 */
function recentStart(log: Sized[], budget: number): number {
  let size = 0;
  let message: { at: number; size: number } | undefined;
  let step: number | undefined;
  for (let i = log.length - 1; i >= 0; i--) {
    const { ev, length } = log[i]!;
    if (isContent(ev)) size += length;
    if (size > budget && step !== undefined) return message && message.size >= budget / 4 ? message.at : step;
    if (isMessage(ev)) message = { at: i, size };
    if (isMessage(ev) || updateOf(ev) === "tool_call") step = i;
  }
  return 0;
}

export interface ReplayBatch {
  list: SessionEvent[];
  /** How many events follow this batch. */
  left: number;
  /** Set when older content was left out: the conversation is whole from this seq on. */
  from?: number;
}

const sized = (events: readonly SessionEvent[]): Sized[] =>
  events.map((e) => {
    const ev = slimEvent(e);
    return { ev, length: JSON.stringify(ev).length };
  });

function cut(log: Sized[], max: number, from?: number): ReplayBatch[] {
  const batches: ReplayBatch[] = [];
  let list: SessionEvent[] = [];
  let size = 0;
  const push = (left: number) => batches.push({ list, left, ...(from === undefined ? {} : { from }) });
  log.forEach(({ ev, length }, i) => {
    if (list.length && size + length > max) {
      push(log.length - i);
      list = [];
      size = 0;
    }
    list.push(ev);
    size += length;
  });
  if (list.length) push(0);
  return batches;
}

/**
 * The events after `after`, in batches of about `max` characters. With `recent`, a first load (`after` = 0) leaves out the
 * conversation older than about that many characters.
 */
export function replayBatches(events: readonly SessionEvent[], after: number, { max = REPLAY_BATCH, recent }: { max?: number; recent?: number } = {}): ReplayBatch[] {
  const unseen = events.filter((e) => e.seq > after);
  // The agent repeats its whole list of commands again and again (a third of a long log); only the latest still says anything.
  const lastCommands = unseen.findLast(isCommandList);
  const fresh = sized(unseen.filter((e) => e === lastCommands || !isCommandList(e)));
  const start = recent === undefined || after > 0 ? 0 : recentStart(fresh, recent);
  const older = new Set(fresh.slice(0, start).filter((x) => isContent(x.ev)));
  if (!older.size) return cut(fresh, max);
  return cut(fresh.filter((x) => !older.has(x)), max, fresh[start]!.ev.seq);
}

/** What a first load left out: the conversation before `before`. */
export const earlierBatches = (events: readonly SessionEvent[], before: number, max = REPLAY_BATCH): ReplayBatch[] =>
  cut(sized(events.filter((e) => e.seq < before && isContent(e))), max);
