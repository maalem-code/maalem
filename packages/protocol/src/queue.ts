/** A prompt typed while the agent was busy, waiting for its turn. Derived from the event log: there is no separate state. */
export interface QueuedPrompt {
  id: string;
  text: string;
  /** User id of whoever queued it. */
  by?: string;
  /** When it was queued (ms). */
  ts: number;
}

export const MAX_QUEUED_PROMPTS = 20;

interface Ev {
  kind: string;
  ts: number;
  data: unknown;
}

/**
 * Applies one event to a queue and returns the new queue (the input is not changed).
 * Events: `prompt_queued {id, text, by?, front?}`, `prompt_dequeued {id, reason}`, `prompt_queue_moved {id, to}`.
 */
export function applyQueueEvent(queue: QueuedPrompt[], ev: Ev): QueuedPrompt[] {
  const d = ev.data as { id?: string; text?: string; by?: string; front?: boolean; to?: number };
  switch (ev.kind) {
    case "prompt_queued": {
      if (typeof d.id !== "string" || typeof d.text !== "string" || queue.some((q) => q.id === d.id)) return queue;
      const item: QueuedPrompt = { id: d.id, text: d.text, ts: ev.ts, ...(d.by ? { by: d.by } : {}) };
      return d.front ? [item, ...queue] : [...queue, item];
    }
    case "prompt_dequeued":
      return queue.filter((q) => q.id !== d.id);
    case "prompt_queue_moved": {
      const from = queue.findIndex((q) => q.id === d.id);
      if (from < 0 || typeof d.to !== "number") return queue;
      const next = [...queue];
      const [item] = next.splice(from, 1);
      next.splice(Math.max(0, Math.min(next.length, Math.trunc(d.to))), 0, item!);
      return next;
    }
    default:
      return queue;
  }
}

export const foldPromptQueue = (events: Ev[]): QueuedPrompt[] => events.reduce(applyQueueEvent, [] as QueuedPrompt[]);
