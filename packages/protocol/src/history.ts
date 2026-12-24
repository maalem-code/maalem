import type { SessionEvent } from "./types.js";

/**
 * Sessions an agent kept on this machine outside Maalem (for Claude Code: its own transcripts), listed so they can be
 * adopted into a workspace and linked to Maalem sessions. The list only carries metadata; the conversation itself is read on request
 * (`history_open`), by an admin, and never stored.
 */
export interface ExternalSession {
  /** The agent's own id for the session. */
  id: string;
  /** Folder it began in (a project). */
  cwd: string;
  /** Where it works now, when it moved (into a worktree, for one). */
  at?: string;
  title: string;
  /** First thing the person asked, shortened. */
  firstPrompt?: string;
  branch?: string;
  startedAt: number;
  updatedAt: number;
  /** Spent on it, in USD, when the agent recorded it. */
  costUsd?: number;
  /** The agent is driven from elsewhere (Remote Control / bridge): its work may continue outside this machine. */
  remote?: boolean;
  /** Bytes its conversation takes on disk, when known. */
  size?: number;
  /** The registered repository its folder is in (a linked worktree stands for its repository). */
  repoId?: string;
  /** Its folder is in a repository that is not registered: the main folder of it, to offer to add it. */
  root?: string;
  /** Maalem holds a copy of it (see `KeptSession`). */
  kept?: boolean;
  /**
   * Only in `history`: the agent no longer has the original. What is listed is the copy Maalem kept (`kept`), or without one, the copy made for
   * a Maalem session that went on with it.
   */
  gone?: boolean;
  /** Of a copy made to go on in Maalem: the session it was made from. */
  copyOf?: string;
  /** A Maalem session that is not closed already goes on with it (its id), so adopting it again would fork it. */
  maalemSession?: string;
  /** It works in a git worktree of its own, not in the repository's main folder. */
  worktree?: boolean;
  /** The folder is one of Maalem's own worktrees. */
  inMaalem?: boolean;
}

/**
 * A copy Maalem holds of a session an agent kept outside it. Not a Maalem session: no worktree, no agent. It is read with `history_open`
 * and gone on with through `create` + `adopt`, like the original, which is used as long as it exists.
 */
export interface KeptSession extends ExternalSession {
  agent: string;
  keptAt: number;
  /** The account that asked for it. */
  keptBy?: string;
  /** The workspace it was filed under (absent when that workspace is gone). */
  workspaceId?: string;
}

/** The conversation of an external session, as events the transcript can draw (long results shortened), read while the agent goes on. */
export interface ExternalConversation {
  title?: string | undefined;
  /** Where it works now. */
  cwd?: string | undefined;
  branch?: string | undefined;
  /** The folders it worked in or wrote to, the latest last. */
  places: string[];
  updatedAt: number;
  events: SessionEvent[];
  /** Give it back to get only what came after. */
  cursor: string;
  /** `events` starts over (first read, or the file was replaced) instead of continuing. */
  reset: boolean;
  /** Events before the first one given (a long conversation starts at its end). */
  earlier: number;
}

/** A file a checkout changes since its branch left the default one. */
export interface FolderChange {
  path: string;
  status: "A" | "M" | "D";
  adds?: number;
  dels?: number;
  /** Not committed yet (or not entirely). */
  pending: boolean;
  /** Not committed here, yet the same as on the default branch: this checkout is only late. */
  onMain?: boolean;
}
export interface FolderChanges {
  id: string;
  name: string;
  dir: string;
  /** A git worktree beside the repository's main folder. */
  worktree?: boolean;
  branch?: string;
  /** The default branch it is compared with. */
  against?: string;
  /** Commits since then, and commits of the default branch this checkout does not have. */
  ahead: number;
  behind: number;
  /** All the changed files (`files` stops at 2000). */
  total: number;
  files: FolderChange[];
  error?: string;
}

/** An end of a link: a Maalem session, or a session of an agent outside Maalem. */
export type LinkEnd = { kind: "maalem"; id: string } | { kind: "external"; agent: string; id: string };

/** "Related" is plain; the others say which way work flows. Links never change what a session does: they are for people (and for handing context over on request). */
export const LINK_KINDS = ["related", "continues", "depends-on"] as const;
export type LinkKind = (typeof LINK_KINDS)[number];

export interface SessionLink {
  id: string;
  workspaceId: string;
  /** `from` continues / depends on `to`. */
  from: LinkEnd;
  to: LinkEnd;
  kind: LinkKind;
  note?: string;
  createdBy?: string;
  createdAt: number;
}
