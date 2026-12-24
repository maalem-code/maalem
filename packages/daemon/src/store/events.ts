import type { SessionEvent } from "@maalem/protocol";
import { Repo } from "./shared.js";

/** The append-only event log of sessions: the source of truth. */
export class EventRepo extends Repo {
  insertEvent(sessionId: string, e: SessionEvent): void {
    this.db
      .query("INSERT INTO events (session_id, seq, ts, kind, data) VALUES ($s, $seq, $ts, $kind, $data)")
      .run({ $s: sessionId, $seq: e.seq, $ts: e.ts, $kind: e.kind, $data: JSON.stringify(e.data ?? null) });
  }

  /** The updates that speak of one tool call (without reading the whole log, which can be large). */
  loadToolUpdates(sessionId: string, toolCallId: string): SessionEvent[] {
    const rows = this.db
      .query("SELECT seq, ts, kind, data FROM events WHERE session_id = $s AND kind = 'update' AND instr(data, $id) > 0 ORDER BY seq")
      .all({ $s: sessionId, $id: toolCallId }) as { seq: number; ts: number; kind: string; data: string }[];
    return rows.map((r) => ({ seq: r.seq, ts: r.ts, kind: r.kind, data: JSON.parse(r.data) }));
  }

  loadEvents(sessionId: string): SessionEvent[] {
    const rows = this.db
      .query("SELECT seq, ts, kind, data FROM events WHERE session_id = $s ORDER BY seq")
      .all({ $s: sessionId }) as { seq: number; ts: number; kind: string; data: string }[];
    return rows.map((r) => ({ seq: r.seq, ts: r.ts, kind: r.kind, data: JSON.parse(r.data) }));
  }
}
