import { eventAs } from "./events.js";
import type { SessionEvent } from "./index.js";

/** What the event log says about a session, for the facts that are also kept on its row. A field is absent when the log never said it. */
export interface SessionFacts {
  title?: string;
  mode?: string;
  /** The agent-side session id of the latest `session_created`. */
  acpSessionId?: string;
  /** The state of the latest `state` event. */
  state?: string;
}

/**
 * The log is the source of truth; the session row is a copy kept for quick listing. After a crash (or data written before the two
 * were updated together) they can differ: this reads the log so the row can be repaired. Latest event wins; odd payloads are skipped.
 */
export function foldSessionFacts(events: SessionEvent[]): SessionFacts {
  const f: SessionFacts = {};
  for (const e of events) {
    const titled = eventAs(e, "titled");
    if (titled && typeof titled.data.title === "string" && titled.data.title) f.title = titled.data.title;
    const renamed = eventAs(e, "renamed");
    if (renamed && typeof renamed.data.to === "string" && renamed.data.to) f.title = renamed.data.to;
    const mode = eventAs(e, "mode");
    if (mode && typeof mode.data.mode === "string" && mode.data.mode) f.mode = mode.data.mode;
    const created = eventAs(e, "session_created");
    if (created && typeof created.data.acpSessionId === "string" && created.data.acpSessionId) f.acpSessionId = created.data.acpSessionId;
    const state = eventAs(e, "state");
    if (state && typeof state.data.state === "string") f.state = state.data.state;
  }
  return f;
}
