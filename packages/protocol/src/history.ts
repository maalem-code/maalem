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
  /** A Maalem session already runs it (its id), so adopting it again would fork it. */
  maalemSession?: string;
  /** It works in a git worktree of its own, not in the repository's main folder. */
  worktree?: boolean;
  /** The folder is one of Maalem's own worktrees. */
  inMaalem?: boolean;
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
