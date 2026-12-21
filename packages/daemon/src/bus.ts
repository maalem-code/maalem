import type { ServerMessage, SessionEvent, SessionSummary } from "@maalem/protocol";
import { reactionsTo, type Reaction } from "./reactions.js";

/** What happens in the daemon that others care about: a session wrote an event, changed state or was retitled. */
export type DaemonEvent =
  | { type: "session_event"; session: string; ev: SessionEvent }
  | { type: "session_state"; session: string }
  | { type: "session_title"; session: string };

export type Subscriber = (e: DaemonEvent) => void;

/**
 * An in-process bus: sessions publish, subscribers react. A subscriber that throws never stops the others (it is reported
 * and the event goes on), so a broken projection cannot silence the reactions to a turn's end.
 */
export class Bus {
  private subs = new Set<Subscriber>();
  constructor(private readonly onError: (err: unknown, e: DaemonEvent) => void = (err) => console.warn(`maalem: subscriber failed: ${err instanceof Error ? err.message : err}`)) {}
  subscribe(fn: Subscriber): () => void {
    this.subs.add(fn);
    return () => this.subs.delete(fn);
  }
  publish(e: DaemonEvent): void {
    for (const fn of [...this.subs]) {
      try {
        fn(e);
      } catch (err) {
        this.onError(err, e);
      }
    }
  }
}

/**
 * The projection to pages: what a person's screen must be told. Events go out as they are; the session list is resent when
 * a session changes state or title, or when an event changes its summary (`refresh_sessions`).
 */
export function projector(o: { broadcast: (m: ServerMessage) => void; listSessions: () => SessionSummary[] }): Subscriber {
  return (e) => {
    switch (e.type) {
      case "session_event":
        o.broadcast({ t: "event", session: e.session, ev: e.ev });
        if (reactionsTo(e.ev).some((r) => r.do === "refresh_sessions")) o.broadcast({ t: "sessions", list: o.listSessions() });
        break;
      case "session_state":
      case "session_title":
        o.broadcast({ t: "sessions", list: o.listSessions() });
        break;
      default:
        e satisfies never;
    }
  };
}

/** The reactions (diff, budgets, checks) the daemon performs because of an event; `refresh_sessions` belongs to the projection. */
export function reactor(run: (session: string, r: Exclude<Reaction, { do: "refresh_sessions" }>) => void): Subscriber {
  return (e) => {
    if (e.type !== "session_event") return;
    for (const r of reactionsTo(e.ev)) if (r.do !== "refresh_sessions") run(e.session, r);
  };
}
