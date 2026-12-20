import { forbidden } from "@maalem/protocol";
import type { UserInfo } from "@maalem/protocol";

/** What `keepRace` needs to know of a session of a race. */
export interface RaceMember {
  id: string;
  raceId?: string | undefined;
  createdBy?: string | undefined;
  agentId: string;
  title: string;
}

export interface KeepRaceDeps<S extends RaceMember> {
  /** Every open session of the daemon. */
  sessions(): Iterable<S>;
  /** May this person remove a session started by `createdBy`? */
  canRemove(me: UserInfo, createdBy: string | undefined): boolean;
  /** Close a loser for good (worktree and branch removed) and forget it everywhere. */
  discard(loser: S): Promise<void>;
}

/**
 * A race ends only when a person keeps one session: the others are removed. All or nothing as to permission (nobody is removed if the
 * person may not remove one of them), and the choice is recorded on the winner before anything is removed, so the audit says who chose
 * what even if a removal then fails. Returns the discarded sessions.
 */
export async function keepRace<S extends RaceMember & { note(kind: "race_kept", data: { by: string; discarded: { id: string; agent: string; title: string }[] }): void; endRace(): void }>(
  winner: S,
  me: UserInfo,
  d: KeepRaceDeps<S>,
): Promise<S[]> {
  if (!winner.raceId) throw new Error("this session is not part of a race");
  const losers = [...d.sessions()].filter((x) => x.raceId === winner.raceId && x.id !== winner.id);
  for (const o of losers) if (!d.canRemove(me, o.createdBy)) throw forbidden("only the person who started a session (or an admin) can remove it");
  winner.note("race_kept", { by: me.id, discarded: losers.map((o) => ({ id: o.id, agent: o.agentId, title: o.title })) });
  winner.endRace();
  for (const o of losers) await d.discard(o);
  return losers;
}
