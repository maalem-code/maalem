import type { SessionEvent } from "@maalem/protocol";
import { slimEvent } from "./slim.js";

/**
 * How the log a page has not seen is cut up to be sent. One message per session made the page wait without a sign of
 * progress, and a long session's one (9 MB) came close to what a WebRTC page accepts (RTC_MAX_CHUNKS): beyond it the
 * session never loaded at all.
 */
export const REPLAY_BATCH = 256 * 1024;

const isCommandList = (ev: SessionEvent) => {
  const data = ev.data as { sessionUpdate?: string; update?: { sessionUpdate?: string } } | undefined;
  return ev.kind === "update" && (data?.update ?? data)?.sessionUpdate === "available_commands_update";
};

/** The events after `after`, in batches of about `max` characters; `left` is how many follow each batch. */
export function replayBatches(events: readonly SessionEvent[], after: number, max = REPLAY_BATCH): { list: SessionEvent[]; left: number }[] {
  const unseen = events.filter((e) => e.seq > after);
  // The agent repeats its whole list of commands again and again (a third of a long log); only the latest still says anything.
  const lastCommands = unseen.findLast(isCommandList);
  const fresh = unseen.filter((e) => e === lastCommands || !isCommandList(e));
  const batches: { list: SessionEvent[]; left: number }[] = [];
  let list: SessionEvent[] = [];
  let size = 0;
  fresh.forEach((ev, i) => {
    const slim = slimEvent(ev);
    const length = JSON.stringify(slim).length;
    if (list.length && size + length > max) {
      batches.push({ list, left: fresh.length - i });
      list = [];
      size = 0;
    }
    list.push(slim);
    size += length;
  });
  if (list.length) batches.push({ list, left: 0 });
  return batches;
}
