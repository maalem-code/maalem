/** What every forge (GitHub, GitLab…) is reduced to: the same pull request model and the same operations. */

export type PrState = "open" | "closed" | "merged";

export interface PrSummary {
  number: number;
  title: string;
  author: string;
  state: PrState;
  draft: boolean;
  /** Source branch and target branch. */
  head: string;
  base: string;
  /** Epoch milliseconds. */
  updatedAt: number;
  url: string;
}

export interface PrComment {
  id: string;
  author: string;
  body: string;
  createdAt: number;
  /** A plain comment, a review (with its verdict in `verdict`) or a comment on a line of the diff. */
  kind: "comment" | "review" | "inline";
  verdict?: "approved" | "changes_requested" | "commented" | "dismissed";
  path?: string;
  /** Line in the new version of the file (inline comments on the old side have `side: "old"`). */
  line?: number;
  side?: "old" | "new";
}

export interface PrCheck {
  name: string;
  status: "success" | "failure" | "pending" | "neutral";
  url?: string;
}

export interface PrFile {
  path: string;
  adds: number;
  dels: number;
}

export interface PrDetail extends PrSummary {
  body: string;
  labels: string[];
  reviewers: string[];
  checks: PrCheck[];
  files: PrFile[];
  comments: PrComment[];
  /** null = unknown / still being computed. */
  mergeable: boolean | null;
  approvals: number;
}

export type MergeMethod = "merge" | "squash" | "rebase";
export type Verdict = "approve" | "request_changes" | "comment";

export interface Capabilities {
  /** The forge has a first-class "request changes" review verdict. */
  requestChanges: boolean;
  mergeMethods: MergeMethod[];
}

/** One forge's access to its pull requests. Every call runs for the repository whose checkout is `dir`. */
export interface ForgeAdapter {
  readonly capabilities: Capabilities;
  /** Can this machine talk to the forge (CLI installed and signed in, token set…)? */
  available(): Promise<{ ok: true } | { ok: false; reason: string }>;
  list(dir: string, state: "open" | "closed" | "all"): Promise<PrSummary[]>;
  detail(dir: string, number: number): Promise<PrDetail>;
  /** Unified diff (`diff --git …`) of the whole pull request. */
  diff(dir: string, number: number): Promise<string>;
  comment(dir: string, number: number, body: string): Promise<void>;
  /** A comment on a line of the diff. The adapter looks up whatever commit reference the forge needs. */
  inline(dir: string, number: number, c: { path: string; line: number; side: "old" | "new"; body: string }): Promise<void>;
  review(dir: string, number: number, r: { verdict: Verdict; body: string }): Promise<void>;
  merge(dir: string, number: number, method: MergeMethod): Promise<void>;
  close(dir: string, number: number): Promise<void>;
}
