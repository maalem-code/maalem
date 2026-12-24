/**
 * The extension API of Maalem.
 *
 * An extension is a small module with a daemon half (runs next to the repositories, can start agents and
 * handle messages) and/or a UI half (adds tabs and panels). Both halves are optional and independent:
 * the daemon half is loaded by the daemon, the UI half by the browser, and they talk through one generic
 * message channel (`ext` messages), so the core protocol never has to know about any extension.
 *
 * Everything the app ships with that is not the core (Claude Code as an agent, the Android emulator…)
 * is an extension written against this file.
 */
import type http from "node:http";
import type { ExternalConversation, ExternalSession, QuotaPoolInfo, SettingDef, UserInfo } from "@maalem/protocol";

export type { QuotaPoolInfo, SettingDef, UserInfo };

// ---------------------------------------------------------------------------------------------
// Daemon half
// ---------------------------------------------------------------------------------------------

/** How to start an ACP agent: the daemon speaks ACP over the process's stdin/stdout. */
export interface AgentLaunch {
  command: string;
  args: string[];
  /** Added to the daemon's environment. */
  env?: Record<string, string>;
}

/** What an agent provider can call back into. */
export interface AgentHost {
  /** Account quota the agent pushes (shown in the usage popup). */
  reportQuota(pools: QuotaPoolInfo[]): void;
}

/**
 * An agent the user can run sessions with. Anything that speaks ACP qualifies; features that only some
 * agents have (quota, prompt suggestions…) are declared here and simply absent for the others.
 */
export interface AgentProvider {
  /** Stable id, stored with each session. */
  id: string;
  label: string;
  description?: string;
  /** Can it run on this machine right now? (binary installed, signed in…) Default: yes. */
  availability?(): Promise<{ ok: true } | { ok: false; reason: string }>;
  launch(ctx: { cwd: string }): AgentLaunch;
  /**
   * Where this agent keeps its own state (login, settings, caches), so it can still write there when Maalem confines it to the
   * session's worktrees. `~` is the home folder; a trailing `*` also covers files that start with the name (backups).
   */
  confinement?: { writable?: string[] };
  /** Merged into the ACP client capabilities sent in `initialize`. */
  clientCapabilities?: Record<string, unknown>;
  /**
   * Sessions this agent kept on this machine outside Maalem, so they can be listed, adopted and linked. Optional: an agent
   * without it simply has no history page. Only for admins.
   *
   * `kept` is the folder `keep` filled for that session, if any: to use when the agent's own copy is gone (the original wins).
   */
  history?: {
    /** With `since` (ms), only the sessions written to after it. `gone` on the ones of which only a copy made by `prepare` is left. */
    list(since?: number): Promise<ExternalSession[]>;
    /** The conversation of a session, readable while the agent goes on: with `cursor`, only what came after; `all`, from the start. */
    open?(id: string, cursor?: string, all?: boolean, kept?: string): Promise<ExternalConversation>;
    /**
     * Make session `id` resumable by a new session running in `cwd` (before the agent starts), as it is now. Returns the id to resume,
     * better one of its own: under the same one an agent may go on writing in the original. Must not touch the original.
     */
    prepare(id: string, cwd: string, kept?: string): Promise<string>;
    /** Take back what `prepare` put for `cwd` (`id`: the one it returned): the new session could not be started. Called while `cwd` still exists; never touches the original. */
    discard?(id: string, cwd: string): Promise<void>;
    /**
     * Put in the folder `dir` what it takes to read and resume the session once the agent deleted it, and describe what the copy holds. Called
     * again to bring the copy up to date; when there is nothing newer (the original is gone) the copy stays. An interrupted call must not
     * leave something that would be taken for a good copy, nor may a version that holds no conversation replace one that does. `dir` exists; `meta.json` in it is not yours.
     */
    keep?(id: string, dir: string): Promise<ExternalSession>;
    /** Put the session kept in `dir` back in the agent's own history, unless it is still there: never overwrites. */
    restore?(id: string, dir: string): Promise<void>;
    /** Shell command that goes on with session `id` in the agent's own program, in the folder it ran in. */
    continueCommand?(id: string, cwd: string): string;
    /** Plain text gist of a session (title, first request, last exchanges), a few thousand characters at most. */
    digest(id: string, kept?: string): Promise<string>;
  };
  /**
   * Reads the agent's own convention for naming a tool call and its parent out of the `_meta` of an ACP tool call or update
   * (the core knows no agent's convention; without this, tool names are not known and subagent calls are not nested).
   */
  toolMeta?(meta: unknown): { name?: string; parentId?: string | null };
  /** Account quota: a request to ask for it and a notification the agent pushes (both carry `{ pools }`). */
  quota?: { statusMethod: string; updateMethod: string; supported(agentCapabilities: unknown): boolean };
}

export interface DaemonContext {
  readonly dataDir: string;
  /** This extension's section of `<data>/config.json` (`extensions.config.<id>`). */
  readonly config: Record<string, unknown>;
  log(message: string): void;
  /** Directories of a session (its worktrees); empty when the session does not exist. */
  sessionDirs(sessionId: string): string[];
  /** The registered repositories (their main checkouts). Extensions must only touch paths that come from here or from `sessionDirs`. */
  repos(): { id: string; name: string; path: string }[];
}

/** One request coming from the UI. */
export interface ExtRequest {
  user: UserInfo;
  /** The workspace the page showed when it sent this (undefined: a script that opened none, which sees everything). */
  workspaceId?: string;
  /** Answer to the client that asked. */
  reply(type: string, data?: unknown): void;
  /** The repositories of the page's workspace. Prefer this to `ctx.repos()` in a handler: another workspace's repositories are not the page's business. */
  repos(): { id: string; name: string; path: string }[];
  /** Directories of a session of the page's workspace; empty for any other session. Prefer this to `ctx.sessionDirs()` in a handler. */
  sessionDirs(sessionId: string): string[];
  /**
   * Delivery bookkeeping for an action that lands a branch (merge, close…) on a forge. If a Maalem session of the page's workspace owns
   * `branch` in repository `repoId`, `check()` throws when that workspace requires green checks before a merge and they are not,
   * and `record()` writes the action to that session's audit log. With no such session both do nothing (a pull request made elsewhere).
   */
  delivery(repoId: string, branch: string): { check(): void; record(action: string, detail?: string): void };
}

export interface DaemonContributions {
  agents?: AgentProvider[];
  /** Settings of this extension, shown in the settings page. Keys must start with `<extension id>.`. */
  settings?: SettingDef[];
  /**
   * Handlers for `{ t: "ext", ext: <id>, type, data }` messages, keyed by `type`.
   * `data` is untrusted input: validate it (zod is available). Throw to report an error to the user.
   */
  handlers?: Record<string, (data: unknown, req: ExtRequest) => void | Promise<void>>;
  /** `GET /api/ext/<id>/<name>` for binary or streaming responses (authenticated). */
  routes?: Record<string, (req: http.IncomingMessage, res: http.ServerResponse, user: UserInfo) => void | Promise<void>>;
  /**
   * Per Preview tab id: does it have something to show for a session working in these folders? A tab whose answer is no is
   * hidden unless the session's agent asks for it; a tab without an entry here is always shown. Keep it cheap: it is polled.
   */
  previews?: Record<string, (dirs: string[]) => boolean | Promise<boolean>>;
  dispose?(): void | Promise<void>;
}

export interface DaemonExtension {
  /** Lowercase letters, digits and dashes. */
  id: string;
  name: string;
  version: string;
  description?: string;
  activate(ctx: DaemonContext): DaemonContributions | Promise<DaemonContributions>;
}
export const defineExtension = <T extends DaemonExtension>(e: T): T => e;

// ---------------------------------------------------------------------------------------------
// UI half
// ---------------------------------------------------------------------------------------------

/** A Vue component (kept loose so this package needs no UI dependency). */
export type UiComponent = unknown;

export interface UiApi {
  readonly extensionId: string;
  /** The host's Vue, for extensions that are not bundled with the app (they cannot import "vue" themselves). */
  readonly vue: unknown;
  /** The session shown by the UI. A function so that it stays reactive when called from a component. */
  selectedSessionId(): string | null;
  /** The value in force of a setting (yours or the core's), for the current user and workspace. A function so that it stays reactive. */
  setting<T extends boolean | number | string>(key: string): T | undefined;
  /** The repositories of the current workspace. A function so that it stays reactive when called from a component. */
  workspaceRepos(): { id: string; name: string }[];
  /** Add a tab to the Preview view. */
  previewTab(tab: { id: string; label: string; component: UiComponent; order?: number }): void;
  /**
   * Add an icon to the activity bar (the narrow bar on the left). Clicking it shows `panel` in the side panel (a compact list) and/or
   * `view` in the main area (the full page). With only a `view`, the side panel is left as it is.
   * `icon` is a name from the host's set (kebab-case: "git-branch", "git-pull-request", "git-merge", "smartphone", "package", "puzzle"…);
   * an unknown name gets a generic icon. `badge` is read reactively: a number is shown on the icon, nothing hides it.
   */
  activityItem(item: { id: string; label: string; icon?: string; order?: number; panel?: UiComponent; view?: UiComponent; badge?: () => number | undefined }): void;
  /** Show the full `view` of one of this extension's activity items in the main area (default: its first one that has a view). */
  openView(itemId?: string): void;
  /** Send an `ext` message to this extension's daemon half. */
  send(type: string, data?: unknown): void;
  /** Receive `ext` messages of this extension. Returns an unsubscribe function. */
  on(type: string, handler: (data: unknown) => void): () => void;
  toast: { success(message: string): void; error(message: string): void };
}

export interface UiExtension {
  id: string;
  activate(api: UiApi): void;
}
export const defineUiExtension = <T extends UiExtension>(e: T): T => e;

// ---------------------------------------------------------------------------------------------
// What the daemon tells every client
// ---------------------------------------------------------------------------------------------

export interface ExtensionInfo {
  id: string;
  name: string;
  version: string;
  description?: string;
  /** Shipped with the app (true) or loaded from `<data>/extensions/<id>/`. */
  builtin: boolean;
  /** Set when the extension failed to load. */
  error?: string;
  /** URL of the UI module of an external extension. */
  ui?: string;
}
