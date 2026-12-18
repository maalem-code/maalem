/**
 * Sessions an agent kept on this machine outside Maalem (for Claude Code: its own transcripts), listed so they can be
 * adopted into a workspace and linked to Maalem sessions. Only metadata travels: never the transcript itself.
 */
export interface ExternalSession {
  /** The agent's own id for the session. */
  id: string;
  /** Folder it ran in (a project). */
  cwd: string;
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
  /** The folder is one of Maalem's own worktrees. */
  inMaalem?: boolean;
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
