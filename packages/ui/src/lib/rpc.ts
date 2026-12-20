/**
 * Requests whose answer arrives later as a separate message. `expect` registers a waiter under a key (an id the page generated, or
 * something the answer repeats, such as a URL), runs the send, and gives a promise that settles with the answer, or with `expired`
 * when none comes in time. `answer` settles the waiter of a key. One waiter per key: a second `expect` for a key that is still
 * waiting settles the first one as expired, so a late timer of the old request can never remove the new one.
 */
type Timers = { set(fn: () => void, ms: number): ReturnType<typeof setTimeout>; clear(t: ReturnType<typeof setTimeout>): void };
// wrapped, not `{ set: setTimeout }`: a browser's setTimeout throws "Illegal invocation" when called as a method of another object
const realTimers: Timers = { set: (fn, ms) => setTimeout(fn, ms), clear: (t) => clearTimeout(t) };

export function createRpc(timers: Timers = realTimers) {
  const waiting = new Map<string, { settle: (v: unknown) => void; expired: unknown; timer: ReturnType<typeof setTimeout> }>();
  let seq = 0;

  function finish(key: string, value: unknown, only?: object): boolean {
    const w = waiting.get(key);
    if (!w || (only && w !== only)) return false;
    waiting.delete(key);
    timers.clear(w.timer);
    w.settle(value);
    return true;
  }

  return {
    /** A fresh id for a request (`prefix` + a counter, plus the time so two page loads never share one). */
    id(prefix: string): string {
      return `${prefix}${Date.now().toString(36)}${++seq}`;
    },
    expect<T>(key: string, timeoutMs: number, expired: T, start: () => void): Promise<T> {
      finish(key, waiting.get(key)?.expired); // a previous request under the same key gives up
      let entry!: { settle: (v: unknown) => void; expired: unknown; timer: ReturnType<typeof setTimeout> };
      const promise = new Promise<T>((resolve) => {
        entry = { settle: resolve as (v: unknown) => void, expired, timer: timers.set(() => void finish(key, expired, entry), timeoutMs) };
        waiting.set(key, entry);
      });
      try {
        start();
      } catch (e) {
        waiting.delete(key);
        timers.clear(entry.timer);
        throw e;
      }
      return promise;
    },
    /** The answer to a request arrived. Returns whether anybody was waiting for it. */
    answer(key: string, value: unknown): boolean {
      return finish(key, value);
    },
    pending: () => waiting.size,
  };
}
export type Rpc = ReturnType<typeof createRpc>;
