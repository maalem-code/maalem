import { BACKGROUND_LOST_NOTICE, backgroundTasksStarted, canChangeOptions, canDrain, interruptedByStop, isResumable, planSubmit, turnRunning, wasActive } from "./session-rules.js";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, rmdir, writeFile } from "node:fs/promises";
import path from "node:path";
import * as acp from "@agentclientprotocol/sdk/unstable";
import type { AgentProvider } from "@maalem/ext-api";
import { DEFAULT_AGENT, UNTITLED, applyQueueEvent, describeGate, foldSessionFacts, type EventData, type EventKind, type NoteKind, type CheckDef, type GateOutcome, type ApprovalRule, foldPromptQueue, MAX_QUEUED_PROMPTS, type MountInfo, type QueuedPrompt, type QuotaPoolInfo, type RepoInfo, type SessionEvent, type SessionState, type SessionSummary, type PendingAsk, type TurnPart } from "@maalem/protocol";
import type { CheckoutFiles } from "./browse.js";
import type { SearchOpts } from "./search.js";
import { clientCapabilities, launchProcess, type AgentLink, type AgentLauncher, type ClientSide, type LaunchedAgent } from "./agent-link.js";
import { isAuthRequired, isOwnLogin, loginMethods, runLogin, type LoginMethod, type LoginRun } from "./agent-login.js";
import { decidePermission } from "./permission-policy.js";
import { WorktreeFiles, type Mount } from "./worktree-files.js";
import { runCommand } from "./checks.js";
import { baseOf } from "./folder-changes.js";
import { carryPending, refuseTooLarge } from "./carry.js";
import { commitOf, createWorktree, removeWorktree } from "./git.js";
import { changedBetween, dropTrees, keepTrees, takeSnapshot, type Snapshot } from "./snapshots.js";
import { startPoints } from "./start-point.js";
import type { SessionRow, SessionRowPatch, Store } from "./store.js";

type McpServerConfig = acp.NewSessionRequest["mcpServers"][number];

export type { Mount };

const MAX_ASK_TITLE = 300;

interface PendingPermission {
  resolve: (r: acp.RequestPermissionResponse) => void;
  ask: PendingAsk;
}

/** A session to go on with that an agent kept outside Maalem. */
export interface Adoption {
  /** The agent's own id for it. */
  id: string;
  /** Copy what the checkout it used has not committed. */
  carry?: boolean | undefined;
}

/** What a session needs from the daemon around it. The app builds one and hands it to every session; tests hand in a fake. */
export interface SessionServices {
  /** Finds the agent provider (an extension's contribution) by id. */
  agentFor(id: string): AgentProvider | undefined;
  /** Where the daemon keeps its data, which a confined agent may not read. */
  dataDir: string;
  /** The MCP servers (our coordination tools) offered to a session. */
  mcpServersFor?(sessionId: string): McpServerConfig[];
  /** Account quota pushed by the agent (`quota/status_update`). */
  onQuota?(pools: QuotaPoolInfo[]): void;
  /** Why this session may not get a new prompt right now (a budget is used up), or undefined. */
  budgetBlock?(s: Session): string | undefined;
  /** Whether this session's agent must run confined (the workspace's setting). */
  confinementMode?(s: Session): "off" | "files";
  /** The approval rules of a workspace. */
  rulesFor?(workspaceId: string | undefined): ApprovalRule[];
  /** The permission mode the settings ask new sessions to start in (undefined: manual). */
  defaultMode?(workspaceId: string | undefined): string | undefined;
  /** Whether a permission request is one of our own coordination tools (their real gate is the human handoff approval). */
  /** `toolName`: the agent's name for the tool, as its provider reads it. */
  isOwnTool?(params: acp.RequestPermissionRequest, toolName?: string): boolean;
  /** The folder of the copy Maalem kept of an outside session, if any (its provider uses it when the original is gone). */
  keptDir?(agentId: string, externalId: string): string | undefined;
  /** Bytes free on the disk of a folder (tests hand in their own). */
  freeBytes?(dir: string): Promise<number>;
  /** Starts agents (default: the provider's process). Tests hand in an in-memory agent. */
  launchAgent?: AgentLauncher;
}

/**
 * One session = one git worktree + (while running) one ACP agent process.
 *
 * The daemon is the ACP *client*: it answers permission and fs requests and mirrors everything the
 * agent says into an append-only event log. Both the session row and the log live in SQLite, so a
 * session outlives the daemon and the agent process: after a restart it comes back `suspended`,
 * and `resume()` restarts the agent and restores its context with `session/resume`.
 */
/** A summary lists this many files per repository; the diff itself has them all. */
const MAX_TURN_FILES = 300;
const OUTSIDE_QUIET_MS = 15_000;

export class Session {
  readonly id: string;
  readonly createdAt: number;
  readonly createdBy?: string;
  /** Id of the agent provider that runs this session. */
  readonly agentId: string;
  state: SessionState;
  title: string;
  events: SessionEvent[];
  /** Prompts waiting for the agent to be free; a fold of the event log, kept up to date by `emit`. */
  queued: QueuedPrompt[] = [];
  readonly mounts: Mount[];
  /** Where the agent runs: the worktree (one repo) or a folder with one worktree per repo. */
  readonly cwd: string;
  taskId?: string;
  workspaceId?: string;
  raceId?: string;
  /** A reviewer session: the id of the session whose diff it reads. */
  reviewOf?: string;
  /** The outside session it goes on with (the agent's own id for it, which stays the same when the agent loses the context and begins another). */
  adoptedId?: string;

  private listeners = new Set<(e: SessionEvent) => void>();
  private stateListeners = new Set<() => void>();
  private pending = new Map<string, PendingPermission>();
  /** The agent as it was launched (kept after `kill()` until its exit is reported) and the link to talk to it (gone at `kill()`). */
  private run?: LaunchedAgent;
  private link?: AgentLink;
  private acpSessionId?: string;
  private agentCaps?: acp.AgentCapabilities;
  /** The logins the agent advertised at `initialize` (run again from the page when it asks to be signed in). */
  private logins: LoginMethod[] = [];
  private loginRun?: LoginRun;
  private expectedExit = false;
  private replaying = false; // true while `session/load` re-sends history we already have
  private deleted = false;
  private resuming?: Promise<void>;

  private files: WorktreeFiles;

  /** The daemon is about to bring this session back (it does so one by one): a stop before its turn must not make it forget. */
  resumeDue = false;

  private constructor(
    private store: Store,
    private services: SessionServices,
    init: { row: SessionRow; events: SessionEvent[] },
  ) {
    const { row } = init;
    this.id = row.id;
    this.createdAt = row.created_at;
    if (row.created_by) this.createdBy = row.created_by;
    this.agentId = row.agent ?? DEFAULT_AGENT;
    this.state = row.state;
    this.title = row.title;
    this.acpSessionId = row.acp_session_id ?? undefined;
    this.events = init.events;
    this.queued = foldPromptQueue(init.events);
    try {
      this.chosen = row.config ? (JSON.parse(row.config) as Record<string, string | boolean>) : {};
    } catch {
      this.chosen = {};
    }
    this.taskId = row.task_id ?? undefined;
    this.workspaceId = row.workspace_id ?? undefined;
    this.raceId = row.race_id ?? undefined;
    this.reviewOf = row.review_of ?? undefined;
    const repoPath = new Map(store.workspaces.listRepos().map((r) => [r.id, r.path]));
    this.mounts = store.sessions.listMounts(row.id).map((m) => ({
      name: m.name, repoId: m.repo_id, repoRoot: repoPath.get(m.repo_id) ?? row.repo_root, dir: m.worktree_dir, branch: m.branch, base: m.base,
    }));
    this.cwd = row.cwd ?? row.worktree_dir;
    this.files = new WorktreeFiles(this.mounts, this.cwd);
    const adopted = this.events.find((e) => e.kind === "adopted")?.data as Partial<EventData<"adopted">> | undefined;
    this.adoptedId = adopted?.externalId;
    this.readFrom(adopted?.reviewFrom);
  }

  /**
   * New session over one or several registered repositories: one worktree + branch per repo, then the agent.
   * One repo: the agent runs inside its worktree. Several: in a folder holding one worktree per repo
   * (`<data>/sessions/<id>/<repoName>`), so paths are `<repoName>/<path>`.
   * What fails before the agent is started leaves nothing behind: no worktree, no branch, no transcript prepared for the agent.
   */
  static async create(repos: RepoInfo[], store: Store, services: SessionServices, taskId?: string, createdBy?: string, workspaceId?: string, agentId = DEFAULT_AGENT, raceId?: string, reviewOf?: string, adopt?: Adoption): Promise<Session> {
    if (!repos.length) throw new Error("a session needs at least one repository");
    const id = randomUUID().slice(0, 8);
    const multi = repos.length > 1;
    const sessionDir = path.join(store.dataDir, "sessions", id);
    const made: Mount[] = [];
    const reviewFrom: Record<string, string> = {};
    const history = adopt ? services.agentFor(agentId)?.history : undefined;
    if (adopt && !history) throw new Error(`the agent "${agentId}" cannot adopt sessions`);
    const kept = adopt && services.keptDir?.(agentId, adopt.id);
    // what was said before, and where: a failure here costs the reading, not the session, unless files are to be taken from where it worked
    const past = adopt && (await history!.open?.(adopt.id, undefined, undefined, kept).catch((e) => {
      if (adopt.carry) throw e;
      console.warn(`[${id}] the past conversation could not be read: ${errMsg(e)}`);
    }));
    if (adopt?.carry && !past) throw new Error(`the agent "${agentId}" does not tell where its session worked: its uncommitted work cannot be taken along`);
    const starts = adopt ? await startPoints(repos, past || undefined, !!adopt.carry) : undefined;
    const from = adopt?.carry ? [...starts!.values()].flatMap((p) => p.checkout ?? []) : [];
    if (from.length) await refuseTooLarge(from, multi ? store.dataDir : path.dirname(repos[0]!.path), services.freeBytes);
    let preparedIn: string | undefined;
    let acpSessionId: string | null = null;
    const undo = async () => {
      if (preparedIn && acpSessionId) await history?.discard?.(acpSessionId, preparedIn).catch((e) => console.warn(`[${id}] what was prepared for the agent is left behind: ${errMsg(e)}`));
      for (const m of made) await removeWorktree(m).catch(() => {});
      await rmdir(sessionDir).catch(() => {});
    };
    let carried = 0;
    const left: string[] = [];
    try {
      for (const r of repos) {
        const start = starts?.get(r.id);
        const wt = await createWorktree(r.path, id, multi ? path.join(sessionDir, r.name) : undefined, start?.commit);
        made.push({ ...wt, name: r.name, repoId: r.id });
        if (!adopt || !start) continue;
        // an adopted session comes with work its branch already holds: its review starts where the branch left the default one. Only the
        // review: what there is to deliver is still counted from the import (`base`)
        if (start.used) {
          const { base } = await baseOf(wt.dir);
          if (base !== "HEAD" && base !== wt.base) reviewFrom[r.name] = base;
        }
        if (!start.checkout) continue;
        const moved = await carryPending(start.checkout, wt.dir);
        if ((await commitOf(start.checkout, "HEAD")) !== start.commit) throw new Error(`${start.checkout} moved to another commit while its work was copied: try again`);
        carried += moved.carried;
        left.push(...moved.left.map((f) => (multi ? `${r.name}/${f}` : f)));
      }
      if (adopt) {
        // resume a session the agent kept outside Maalem: its provider makes it findable from the new working directory
        preparedIn = multi ? sessionDir : made[0]!.dir;
        acpSessionId = await history!.prepare(adopt.id, preparedIn, kept);
      }
    } catch (err) {
      await undo();
      throw err;
    }
    const first = made[0]!;
    const now = Date.now();
    const row: SessionRow = {
      id,
      repo_root: first.repoRoot,
      worktree_dir: first.dir,
      branch: first.branch,
      base: first.base,
      title: "",
      state: "starting",
      acp_session_id: acpSessionId,
      mode: null,
      created_at: now,
      updated_at: now,
      cwd: multi ? sessionDir : first.dir,
      task_id: taskId ?? null,
      created_by: createdBy ?? null,
      workspace_id: workspaceId ?? null,
      agent: agentId,
      race_id: raceId ?? null,
      review_of: reviewOf ?? null,
    };
    try {
      store.sessions.createSession(row, made.map((m) => ({ name: m.name, repo_id: m.repoId, worktree_dir: m.dir, branch: m.branch, base: m.base })));
    } catch (err) {
      await undo(); // nothing was recorded
      throw err;
    }
    const s = new Session(store, services, { row, events: [] });
    if (adopt) {
      s.adoptedId = adopt.id;
      s.emit("adopted", { agent: agentId, externalId: adopt.id, ...(createdBy ? { by: createdBy } : {}), ...(Object.keys(reviewFrom).length ? { reviewFrom } : {}), ...(adopt.carry ? { carried } : {}) });
      s.readFrom(reviewFrom);
      if (past?.events.length) s.emit("imported", { entries: past.events, earlier: past.earlier });
      if (past?.title) s.setTitle(past.title, "agent");
      if (adopt.carry && !carried && !left.length) s.emit("error", { message: from.length ? `there was no uncommitted work to bring along in ${from.join(", ")} (what a submodule has is never copied)` : "its uncommitted work could not be brought along: the folder it worked in is gone, or is not in these repositories" });
      if (left.length) s.emit("error", { message: `not everything uncommitted was copied (a repository inside the repository, or a file git no longer follows): ${left.slice(0, 20).join(", ")}${left.length > 20 ? ` and ${left.length - 20} more` : ""}` });
    }
    s.emit("worktree", { cwd: s.cwd, mounts: s.mounts.map((m) => ({ name: m.name, dir: m.dir, branch: m.branch, base: m.base })) });
    try {
      await s.launch();
      await s.openAgentSession();
      s.setState("idle");
    } catch (err) {
      s.kill();
      s.reportFailure(err);
      s.setState("failed");
    }
    return s;
  }

  /** Did this session have an agent running when the daemon last stopped? */
  get wasActiveAtShutdown(): boolean {
    for (let i = this.events.length - 1; i >= 0; i--) {
      const e = this.events[i]!;
      if (e.kind === "suspended") return (e.data as { active?: boolean }).active === true;
    }
    return false;
  }

  /** After a daemon restart: rebuild the session from SQLite. No agent is running yet. */
  static restore(row: SessionRow, store: Store, services: SessionServices): Session {
    const events = store.events.loadEvents(row.id);
    row = repairRow(row, events, store);
    const s = new Session(store, services, { row, events });
    if (row.state === "closed") return s;

    // Approvals that were pending can never be answered now: the agent process is gone.
    const answered = new Set<string>();
    const asked: string[] = [];
    for (const e of s.events) {
      const d = e.data as { id?: string };
      if (e.kind === "permission" && d.id) asked.push(d.id);
      if (e.kind === "permission_resolved" && d.id) answered.add(d.id);
    }
    for (const id of asked.filter((i) => !answered.has(i))) {
      s.emit("permission_resolved", { id, optionId: null, reason: "daemon restarted" });
    }
    // A check that was running when the daemon stopped will never finish.
    const finished = new Set(s.events.filter((e) => e.kind === "check_finished").map((e) => (e.data as { runId?: string }).runId));
    for (const e of s.events.filter((x) => x.kind === "check_started")) {
      const runId = (e.data as { runId?: string }).runId;
      if (runId && !finished.has(runId)) s.emit("check_finished", { runId, status: "error", output: "the daemon stopped while this check was running" });
    }
    if (interruptedByStop(row.state)) {
      s.emit("interrupted", { reason: "daemon restarted during a turn" });
    }
    s.setState("suspended");
    return s;
  }

  onEvent(fn: (e: SessionEvent) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  onState(fn: () => void): () => void {
    this.stateListeners.add(fn);
    return () => this.stateListeners.delete(fn);
  }

  private persistFailed = false;

  /**
   * Appends an event to the log. `row` is what the session row must say because of it (state, title, mode, agent session id): it is
   * written in the same transaction, so the row and the log never disagree about it.
   */
  private emit<K extends EventKind>(kind: K, data: EventData<K>, row?: SessionRowPatch): SessionEvent {
    // the last seq + 1, never the count: a log with holes (old failures, manual repairs) must not make new events collide with stored ones
    const e: SessionEvent = { seq: (this.events[this.events.length - 1]?.seq ?? 0) + 1, ts: Date.now(), kind, data };
    this.events.push(e);
    this.queued = applyQueueEvent(this.queued, e);
    if (!this.deleted) {
      try {
        if (row && Object.keys(row).length) this.store.transaction(() => { this.store.sessions.updateSession(this.id, row); this.store.events.insertEvent(this.id, e); });
        else this.store.events.insertEvent(this.id, e);
      } catch (err) {
        console.error(`[${this.id}] could not persist event ${e.seq} (${kind}):`, errMsg(err));
        // tell the people watching once: the log on disk now has a hole and this session would not survive a restart intact
        if (!this.persistFailed) {
          this.persistFailed = true;
          this.emit("error", { message: `the event log could not be written (${errMsg(err)}): what follows may be lost if the daemon restarts` });
        }
      }
    }
    for (const l of this.listeners) l(e);
    return e;
  }

  private setState(s: SessionState): void {
    if (this.state === s || this.state === "closed") return; // closed is for good: a start that was under way does not bring it back
    this.state = s;
    this.emit("state", { state: s }, { state: s });
    for (const l of this.stateListeners) l();
  }

  /** Not in the middle of a turn, which would go on here too; and nothing said yet is nothing to go on with (the agent keeps no conversation without a turn). */
  private continueCommand(): string | undefined {
    if (!this.acpSessionId || turnRunning(this.state, this.turnClaimed) || !this.events.some((e) => e.kind === "user_prompt" || e.kind === "adopted")) return undefined;
    return this.services.agentFor(this.agentId)?.history?.continueCommand?.(this.acpSessionId, this.cwd);
  }

  /** Browse and review from other commits than the ones the branches started at (by mount name). */
  private readFrom(from: Record<string, string> | undefined): void {
    if (from && Object.keys(from).length) this.files = new WorktreeFiles(this.mounts.map((m) => ({ ...m, base: from[m.name] ?? m.base })), this.cwd);
  }

  summary(): SessionSummary {
    return {
      id: this.id,
      state: this.state,
      title: this.title || UNTITLED,
      taskId: this.taskId,
      ...(this.workspaceId ? { workspaceId: this.workspaceId } : {}),
      ...(this.raceId ? { raceId: this.raceId } : {}),
      ...(this.reviewOf ? { reviewOf: this.reviewOf } : {}),
      agent: this.agentId,
      mounts: this.mountInfos(),
      cwd: this.cwd,
      createdAt: this.createdAt,
      ...(this.continueCommand() ? { continueCommand: this.continueCommand()! } : {}),
      ...(this.createdBy ? { createdBy: this.createdBy } : {}),
      queued: this.queued.length,
      ...(this.pendingConfig.size ? { pendingConfig: Object.fromEntries(this.pendingConfig) } : {}),
      pendingApprovals: this.pending.size,
      ...(this.pending.size ? { ask: this.pending.values().next().value!.ask } : {}),
      inboxPending: this.store.coordination.pendingInbox(this.id).length,
      lastSeq: this.events[this.events.length - 1]?.seq ?? 0,
      resumable: isResumable(this.state, this.mounts.every((m) => existsSync(m.dir))),
    };
  }

  private mountInfos(): MountInfo[] {
    return this.mounts.map((m) => ({ name: m.name, repoId: m.repoId, repo: m.repoRoot, worktree: m.dir, branch: m.branch }));
  }

  setWorkspace(workspaceId: string): void {
    this.workspaceId = workspaceId;
    this.store.sessions.setSessionWorkspace(this.id, workspaceId);
  }
  /** The race is decided: this session is no longer one of several. */
  endRace(): void {
    this.raceId = undefined;
    this.store.sessions.clearRace(this.id);
  }

  setTask(taskId: string | undefined): void {
    this.taskId = taskId;
    this.store.sessions.setSessionTask(this.id, taskId ?? null);
  }

  // ---------- ACP client side ----------

  /** Start the agent (through the launcher: a process, or an in-memory agent in tests) and run `initialize`. */
  private async launch(): Promise<void> {
    this.expectedExit = false;
    const provider = this.services.agentFor(this.agentId);
    if (!provider) throw new Error(`agent "${this.agentId}" is not available (is its extension enabled?)`);
    const launched: LaunchedAgent = (this.services.launchAgent ?? launchProcess)({
      provider,
      cwd: this.cwd,
      mounts: this.mounts,
      confinement: this.services.confinementMode?.(this) ?? "off",
      dataDir: this.services.dataDir,
      client: this.clientSide(provider),
      log: (text) => this.emit("agent_log", { text }),
      exited: (code, signal) => {
        if (this.run !== launched) return; // a newer agent replaced this one
        this.run = undefined;
        this.link = undefined;
        this.emit("agent_exit", { code, signal });
        this.dropPending("agent exited");
        if (!this.expectedExit && this.state !== "closed" && this.state !== "suspended") this.setState("failed");
      },
    });
    this.run = launched;
    this.emit("confinement", launched.confinement);
    this.link = launched.link;

    const init = await launched.link.initialize({
      protocolVersion: acp.PROTOCOL_VERSION,
      clientCapabilities: clientCapabilities(provider),
      clientInfo: { name: "maalem", version: "0.0.0" },
    });
    this.stillOpen();
    this.agentCaps = init.agentCapabilities ?? undefined;
    this.logins = loginMethods(init.authMethods);
    this.emit("initialized", { agentInfo: init.agentInfo, agentCapabilities: init.agentCapabilities, authMethods: init.authMethods });
  }

  /** A person may close (and remove) the session while its agent starts: the start then stops there. */
  private stillOpen(): void {
    if (this.state === "closed") throw new Error("the session was closed while its agent started");
  }

  /** What the agent may ask of us, answered by this session. */
  private clientSide(provider: AgentProvider): ClientSide {
    return {
      update: (params) => {
        if (this.replaying) return; // history we already stored
        const { name, parentId } = provider.toolMeta?.((params.update as { _meta?: unknown })._meta) ?? {};
        this.emit("update", { ...params.update, ...(name ? { toolName: name } : {}), ...(parentId ? { parentToolCallId: parentId } : {}) });
        this.adoptAgentTitle(params.update);
        this.watchOutsideTurns(params.update);
        this.rememberAgentMode(params.update);
      },
      quota: (pools) => this.services.onQuota?.(pools),
      permission: (params) => this.askPermission(params),
      readTextFile: async (params) => {
        const p = this.files.scoped(params.path);
        let content = await readFile(p, "utf8");
        if (params.line || params.limit) {
          const lines = content.split("\n");
          const start = Math.max(0, (params.line ?? 1) - 1);
          content = lines.slice(start, params.limit ? start + params.limit : undefined).join("\n");
        }
        return { content };
      },
      writeTextFile: async (params) => {
        const p = this.files.scoped(params.path);
        await mkdir(path.dirname(p), { recursive: true });
        await writeFile(p, params.content, "utf8");
        this.emit("fs_write", { path: p });
        return {};
      },
    };
  }

  /** Attach to the agent-side session: restore it if we know it, otherwise create it. */
  private async openAgentSession(): Promise<void> {
    // while this runs, what the agent reports are its defaults: they must not replace what was chosen
    this.restoring = true;
    try {
      await this.attachAgentSession();
    } finally {
      this.restoring = false;
    }
  }

  private async attachAgentSession(): Promise<void> {
    const agent = this.link!;
    const cwd = this.cwd;
    let modes: acp.SessionModeState | null | undefined;
    let configOptions: unknown;

    if (this.acpSessionId) {
      const lost = backgroundTasksStarted(this.events); // before this start is logged
      try {
        if (this.agentCaps?.sessionCapabilities?.resume) {
          // Restores the agent's context without replaying the conversation to us.
          const r = await agent.resumeSession({ sessionId: this.acpSessionId, cwd, mcpServers: this.mcpServers() });
          this.stillOpen();
          modes = r.modes;
          configOptions = (r as { configOptions?: unknown }).configOptions;
          this.emit("session_resumed", { acpSessionId: this.acpSessionId, via: "resume", configOptions: configOptions ?? null });
        } else if (this.agentCaps?.loadSession) {
          this.replaying = true;
          try {
            const r = await agent.loadSession({ sessionId: this.acpSessionId, cwd, mcpServers: this.mcpServers() });
            modes = r?.modes;
            configOptions = (r as { configOptions?: unknown } | undefined)?.configOptions;
          } finally {
            this.replaying = false;
          }
          this.stillOpen();
          this.emit("session_resumed", { acpSessionId: this.acpSessionId, via: "load", configOptions: configOptions ?? null });
        } else {
          throw new Error("agent cannot resume sessions");
        }
        await this.applyMode(modes);
        await this.restoreOptions(configOptions);
        // first in line: it goes out as soon as the agent is idle (at once after a daemon restart)
        if (lost && !this.queued.some((q) => q.text === BACKGROUND_LOST_NOTICE)) this.emit("prompt_queued", { id: randomUUID(), text: BACKGROUND_LOST_NOTICE, front: true });
        return;
      } catch (err) {
        this.stillOpen();
        // e.g. the agent's own transcript was purged. Keep the worktree, start a fresh agent session.
        this.emit("context_lost", { message: errMsg(err), previous: this.acpSessionId });
      }
    }

    const created = await agent.newSession({ cwd, mcpServers: this.mcpServers() });
    this.stillOpen();
    this.acpSessionId = created.sessionId;
    this.emit("session_created", { acpSessionId: created.sessionId, modes: created.modes ?? null, configOptions: (created as { configOptions?: unknown }).configOptions ?? null }, { acp_session_id: created.sessionId });
    await this.applyMode(created.modes);
    await this.restoreOptions((created as { configOptions?: unknown }).configOptions);
  }

  /** Puts back what was chosen for this session where the agent starts with something else. The model goes first. */
  private async restoreOptions(reported: unknown): Promise<void> {
    const current = new Map((Array.isArray(reported) ? (reported as { id: string; currentValue?: unknown }[]) : []).map((o) => [o.id, o.currentValue]));
    const order = (id: string) => (id === "model" ? 0 : id === "mode" ? 2 : 1);
    for (const [id, value] of Object.entries(this.chosen).sort(([a], [b]) => order(a) - order(b))) {
      // an option the agent no longer lists is left alone; `mode` is set again even when already right, to tell the page
      if (!current.has(id) || (current.get(id) === value && id !== "mode")) continue;
      await this.applyConfig(id, value).catch((err) => this.emit("error", { message: `could not restore "${id}": ${errMsg(err)}` }));
    }
  }

  /** What was chosen for this session, by config id: saved with it, so a resumed agent gets it back. */
  private chosen: Record<string, string | boolean> = {};
  private restoring = false;

  private remember(configId: string, value: string | boolean): void {
    if (this.chosen[configId] === value) return;
    this.chosen[configId] = value;
    if (!this.deleted) this.store.sessions.updateSession(this.id, { config: JSON.stringify(this.chosen) });
  }

  /** The agent changes its mode on its own too (a plan approved, "allow all edits"): that choice is kept as well. */
  private rememberAgentMode(update: unknown): void {
    if (this.restoring) return;
    const u = update as { sessionUpdate?: string; currentModeId?: unknown; configOptions?: unknown };
    const mode =
      u.sessionUpdate === "current_mode_update" ? u.currentModeId
      : u.sessionUpdate === "config_option_update" && Array.isArray(u.configOptions) ? (u.configOptions as { id: string; currentValue?: unknown }[]).find((o) => o.id === "mode")?.currentValue
      : undefined;
    if (typeof mode === "string") this.remember("mode", mode);
  }

  /** Our coordination tools, offered only when the agent can reach HTTP MCP servers and the session belongs to a task. */
  private mcpServers(): McpServerConfig[] {
    if (!this.services.mcpServersFor || !this.agentCaps?.mcpCapabilities?.http) return [];
    return this.services.mcpServersFor(this.id);
  }

  /** The adapter may start permissive (Claude's is "auto"). Maalem is about control: default to manual. */
  private async applyMode(modes: acp.SessionModeState | null | undefined): Promise<void> {
    const chosen = typeof this.chosen.mode === "string" ? this.chosen.mode : undefined;
    const wanted = chosen ?? this.services.defaultMode?.(this.workspaceId) ?? process.env.MAALEM_MODE ?? "default";
    const available = modes?.availableModes?.map((m) => m.id) ?? [];
    let mode = modes?.currentModeId;
    if (mode !== wanted && available.includes(wanted)) {
      await this.link!.setMode({ sessionId: this.acpSessionId!, modeId: wanted });
      mode = wanted;
    }
    this.emit("mode", { mode }, mode ? { mode } : undefined);
    // the mode a session started in is its own from then on: changing the default later does not move it
    if (mode === wanted && available.includes(wanted)) this.remember("mode", wanted);
  }

  private askPermission(params: acp.RequestPermissionRequest): Promise<acp.RequestPermissionResponse> {
    const decision = decidePermission(params, {
      isOwnTool: this.services.isOwnTool?.(params, this.services.agentFor(this.agentId)?.toolMeta?.(params.toolCall._meta).name) ?? false,
      rules: this.services.rulesFor?.(this.workspaceId) ?? [],
      roots: [this.cwd, ...this.mounts.map((m) => m.dir)],
    });
    if (decision.kind === "answer") {
      this.emit(decision.event, { toolCall: params.toolCall, optionId: decision.optionId, ...(decision.rule ? { rule: decision.rule } : {}) });
      return Promise.resolve({ outcome: { outcome: "selected", optionId: decision.optionId } });
    }
    const id = randomUUID().slice(0, 8);
    return new Promise((resolve) => {
      this.pending.set(id, { resolve, ask: { id, title: (params.toolCall.title ?? "").slice(0, MAX_ASK_TITLE), options: params.options.map((o) => ({ optionId: o.optionId, kind: o.kind, name: o.name })) } });
      this.setState("waiting-approval");
      this.emit("permission", { id, toolCall: params.toolCall, options: params.options, ...(decision.rule ? { rule: decision.rule } : {}) });
    });
  }

  resolvePermission(id: string, optionId: string | null, by?: string): boolean {
    const p = this.pending.get(id);
    if (!p) return false;
    this.pending.delete(id);
    p.resolve(
      optionId
        ? { outcome: { outcome: "selected", optionId } }
        : { outcome: { outcome: "cancelled" } },
    );
    this.emit("permission_resolved", { id, optionId, ...(by ? { by } : {}) });
    if (this.pending.size === 0 && this.state === "waiting-approval") this.setState("working");
    return true;
  }

  /** Answer every open approval with "cancelled" (used once the agent is gone or going away). */
  private dropPending(reason: string): void {
    for (const [id, p] of [...this.pending]) {
      this.pending.delete(id);
      p.resolve({ outcome: { outcome: "cancelled" } });
      this.emit("permission_resolved", { id, optionId: null, reason });
    }
  }

  // ---------- lifecycle ----------

  private kill(): void {
    this.expectedExit = true;
    // forget the link now: the exit report comes later, and until then `resume()` would think the agent is still there
    const link = this.link;
    this.link = undefined;
    link?.close();
  }

  /** Restart the agent and restore its context. No-op if it is already running. */
  resume(): Promise<void> {
    if (this.state === "closed") return Promise.reject(new Error("session is closed"));
    if (this.link) return Promise.resolve();
    this.resuming ??= (async () => {
      try {
        for (const m of this.mounts) if (!existsSync(m.dir)) throw new Error(`worktree is missing: ${m.dir}`);
        this.setState("starting");
        await this.launch();
        await this.openAgentSession();
        this.stillOpen();
        void this.recordChanges(true); // the picture the next changes are compared with
        this.setState("idle");
      } catch (err) {
        this.kill();
        if ((this.state as SessionState) !== "closed") this.reportFailure(err);
        this.setState("failed");
        throw err;
      } finally {
        this.resuming = undefined;
      }
    })();
    return this.resuming;
  }

  /** Stop the agent process but keep everything: the session can be resumed later. */
  async suspend(): Promise<void> {
    if (this.state === "closed") return;
    // remembered in the log: after the next start, a session that had an agent running is brought back on its own
    const active = wasActive(this.state) || this.resumeDue;
    this.resumeDue = false;
    if (turnRunning(this.state, false)) {
      this.emit("interrupted", { reason: "daemon shutdown during a turn" });
    }
    this.emit("suspended", { reason: "daemon shutdown", active });
    this.kill();
    this.dropPending("session suspended");
    this.setState("suspended");
  }

  /** End the session for good (history stays readable). With `removeTree`, delete everything. */
  async close(removeTree: boolean): Promise<void> {
    this.kill();
    this.dropPending("session closed");
    this.setState("closed");
    if (removeTree) {
      // one repository each, so they can go at the same time; wait for all before saying that one failed
      const gone = await Promise.allSettled(this.mounts.map((m) => removeWorktree(m)));
      const failed = gone.find((g) => g.status === "rejected");
      if (failed) throw failed.reason;
      if (this.cwd !== this.mounts[0]?.dir) await rmdir(this.cwd).catch(() => {}); // multi-repo folder; only if empty
      this.deleted = true;
      await Promise.all(this.mounts.map((m) => dropTrees(m.repoRoot, this.id)));
      this.store.sessions.deleteSession(this.id);
    }
  }

  // ---------- what changed, and when ----------

  /** Where each worktree stood the last time it was looked at. */
  private marks = new Map<string, Snapshot>();
  private recording: Promise<void> = Promise.resolve();
  private outsideTimer?: ReturnType<typeof setTimeout>;

  /**
   * Writes a `turn_changes` entry for what changed in the worktrees since the last picture, and takes the next one. `outside`: not
   * during a turn started here (the agent driven from elsewhere, background work, or a person's own edits). Never throws: a
   * repository that cannot be pictured only means no summary.
   */
  private recordChanges(outside: boolean): Promise<void> {
    clearTimeout(this.outsideTimer);
    this.recording = this.recording.then(async () => {
      const parts: TurnPart[] = [];
      for (const m of this.mounts) {
        try {
          const now = await takeSnapshot(m.dir);
          const before = this.marks.get(m.name);
          this.marks.set(m.name, now);
          if (!before) continue;
          const files = await changedBetween(m.dir, before, now);
          if (!files.length) continue;
          await keepTrees(m.dir, this.id, [before.tree, now.tree]);
          parts.push({ mount: m.name, from: before.tree, to: now.tree, files: files.slice(0, MAX_TURN_FILES), ...(files.length > MAX_TURN_FILES ? { more: files.length - MAX_TURN_FILES } : {}) });
        } catch (err) {
          this.marks.delete(m.name);
          if (existsSync(m.dir)) console.error(`[${this.id}] could not record the changes in ${m.name}:`, errMsg(err));
        }
      }
      if (parts.length && !this.deleted) this.emit("turn_changes", { parts, ...(outside ? { outside: true } : {}) });
    });
    return this.recording;
  }

  /** Turns started elsewhere (the Claude app driving this session) have no end we are told of: look once the tools go quiet. */
  private watchOutsideTurns(update: { sessionUpdate?: string; status?: string | null }): void {
    if (turnRunning(this.state, this.turnClaimed) || this.state === "starting" || this.restoring) return;
    if (update.sessionUpdate === "user_message_chunk") void this.recordChanges(true);
    else if (update.sessionUpdate === "tool_call_update" && update.status === "completed") {
      clearTimeout(this.outsideTimer);
      this.outsideTimer = setTimeout(() => void this.recordChanges(true), OUTSIDE_QUIET_MS);
      this.outsideTimer.unref?.();
    }
  }

  // ---------- human -> agent ----------

  /**
   * The agent names its own session (Claude Code's title is the one its own session list shows). It replaces the title taken from
   * the first prompt, unless a person renamed the session or this is a reviewer session.
   */
  private adoptAgentTitle(update: { sessionUpdate?: string; title?: string | null }): void {
    if (update.sessionUpdate !== "session_info_update" || typeof update.title !== "string" || this.reviewOf) return;
    const title = update.title.trim().slice(0, 200);
    if (!title || title === this.title || this.events.some((e) => e.kind === "renamed")) return;
    this.setTitle(title, "agent");
    this.onTitle?.();
  }
  /** Set by the app: the list of sessions changed. */
  onTitle?: () => void;

  /** A title nobody typed (first prompt, the agent's, a review's): recorded in the log and on the row together. */
  setTitle(title: string, source: "prompt" | "agent" | "review"): void {
    this.title = title;
    this.emit("titled", { title, source }, { title });
  }

  /** A person renamed the session. */
  rename(title: string, by: string): void {
    const from = this.title;
    this.title = title;
    this.emit("renamed", { from, to: title, by }, { title });
  }

  /** `onAccepted` runs once the prompt is really on its way (agent ready, turn about to start). */
  async prompt(text: string, onAccepted?: () => void, by?: string): Promise<void> {
    // The check and the claim happen in the same tick: resume() below yields, and two callers (the person, the coordinator's inbox,
    // a review being sent) must not both pass the check while the first is still waking the agent.
    if (turnRunning(this.state, this.turnClaimed)) throw new Error("a turn is already running");
    const blocked = this.services.budgetBlock?.(this);
    if (blocked) throw new Error(blocked);
    this.turnClaimed = true;
    try {
      await this.startTurn(text, onAccepted, by);
    } catch (err) {
      this.turnClaimed = false; // the turn never started
      throw err;
    }
    await this.finishTurn();
  }

  /**
   * True from the moment a prompt is accepted until the session is `working` (the state then says it). It is released before the
   * state changes, because the listeners of `working`/`idle` run at once and may start the next turn.
   */
  private turnClaimed = false;
  private turnRequest?: Promise<unknown>;
  /** The turn has started but the agent does not have the prompt yet; a cancel then keeps it from being sent. */
  private preparing = false;
  private cancelAsked = false;

  /** Wakes the agent if needed and records the prompt; ends with the session `working` and the claim released. */
  private async startTurn(text: string, onAccepted?: () => void, by?: string): Promise<void> {
    await this.resume(); // transparently restarts a suspended/failed session
    if (!this.link || !this.acpSessionId) throw new Error("agent not ready");
    await this.applyPendingConfig(); // left over by a turn that failed
    if (!this.title) {
      this.setTitle(text.slice(0, 80), "prompt");
    }
    const link = this.link;
    const sessionId = this.acpSessionId;
    // `working` before the picture: the message must not look gone, nor the session free, while it is taken
    this.turnClaimed = false;
    this.cancelAsked = false;
    this.preparing = true;
    this.setState("working");
    try {
      await this.recordChanges(true); // what changed since the last turn, and where this one starts from
    } finally {
      this.preparing = false;
    }
    if (this.link !== link) throw new Error("the agent stopped before the message was sent");
    this.emit("user_prompt", by ? { text, by } : { text });
    onAccepted?.();
    this.turnRequest = this.cancelAsked
      ? Promise.resolve({ stopReason: "cancelled" }) // stopped before the agent had it
      : (async () => link.prompt({ sessionId, prompt: [{ type: "text", text }] }))();
    this.turnRequest.catch(() => {}); // handled in finishTurn
  }

  private async finishTurn(): Promise<void> {
    try {
      // tokens of the turn: `usage` on the response, and the adapter's per-model tally in `_meta.quota`
      const res = (await this.turnRequest) as { stopReason?: string; usage?: unknown; _meta?: { quota?: unknown } | null };
      const r = res;
      this.emit("turn_end", { stopReason: res.stopReason, usage: r.usage ?? null, quota: r._meta?.quota ?? null });
      // not waited for: the turn is over now, and the next one takes its place in line behind this picture before it starts
      void this.recordChanges(false);
      await this.applyPendingConfig(); // still `working`: the next queued prompt goes out after it
      this.setState("idle");
    } catch (err) {
      if (this.expectedExit) return; // we stopped the agent on purpose (suspend / close)
      void this.recordChanges(false);
      this.reportFailure(err);
      this.setState("failed");
    }
  }

  /**
   * What the human types: sent now if the agent is free and nothing is waiting, otherwise queued (and sent, in order,
   * as soon as the agent is idle: see `drainQueue`). Resolves once the prompt is sent or queued.
   */
  async submit(text: string, by?: string): Promise<void> {
    const plan = planSubmit({ state: this.state, claimed: this.turnClaimed, queued: this.queued.length, max: MAX_QUEUED_PROMPTS });
    if (plan === "send") return this.prompt(text, undefined, by);
    if (plan === "closed") throw new Error("session is closed");
    if (plan === "full") throw new Error(`too many queued prompts (${MAX_QUEUED_PROMPTS})`);
    this.emit("prompt_queued", { id: randomUUID(), text, ...(by ? { by } : {}) });
    if (plan === "queue-and-resume") void this.resume().catch(() => {}); // idle again => the queue drains (see app.track)
    else this.drainQueue(); // the agent may be idle with older prompts waiting
  }

  /** Sends the first queued prompt if the agent is idle. Returns whether a turn was started. */
  drainQueue(): boolean {
    const next = this.queued[0];
    if (!next || !canDrain({ state: this.state, claimed: this.turnClaimed, queued: this.queued.length, overBudget: !!this.services.budgetBlock?.(this) })) return false; // over budget: the queue waits for a raised budget
    this.emit("prompt_dequeued", { id: next.id, reason: "sent" });
    this.prompt(next.text, undefined, next.by).catch((err) => {
      // the turn never started (agent not ready): keep the text, first in line, and say why
      this.emit("error", { message: `queued prompt not sent: ${errMsg(err)}` });
      this.emit("prompt_queued", { id: next.id, text: next.text, front: true, ...(next.by ? { by: next.by } : {}) });
    });
    return true;
  }

  cancelQueued(id: string, by?: string): void {
    if (!this.queued.some((q) => q.id === id)) throw new Error("this prompt is no longer queued");
    this.emit("prompt_dequeued", { id, reason: "cancelled", ...(by ? { by } : {}) });
  }

  moveQueued(id: string, to: number): void {
    if (!this.queued.some((q) => q.id === id)) throw new Error("this prompt is no longer queued");
    this.emit("prompt_queue_moved", { id, to });
  }

  private runningChecks = new Set<string>();

  /** Runs the given checks in every worktree of the session, one after the other; results are events (`check_started` / `check_finished`). */
  async runChecks(defs: CheckDef[], by?: string): Promise<void> {
    if (this.state === "closed") throw new Error("session is closed");
    for (const def of defs) {
      for (const m of this.mounts) {
        const key = `${def.id}\0${m.name}`;
        if (this.runningChecks.has(key)) continue; // already running: the result will come
        this.runningChecks.add(key);
        const runId = randomUUID().slice(0, 8);
        this.emit("check_started", { runId, checkId: def.id, name: def.name, command: def.command, mount: m.name, ...(by ? { by } : {}) });
        try {
          const r = await runCommand(m.dir, def.command);
          this.emit("check_finished", { runId, status: r.status, ...(r.exitCode !== undefined ? { exitCode: r.exitCode } : {}), durationMs: r.durationMs, output: r.output });
        } catch (err) {
          this.emit("check_finished", { runId, status: "error", output: errMsg(err) });
        } finally {
          this.runningChecks.delete(key);
        }
      }
    }
  }

  /** An error of the agent's, in the log; when it is the agent asking to be signed in again, the ways to do it as well. */
  private reportFailure(err: unknown): void {
    this.emit("error", { message: errMsg(err) });
    if (this.logins.length && isAuthRequired(err)) this.emit("auth_required", { methods: this.logins.map((m) => ({ id: m.id, name: m.name, ...(m.description ? { description: m.description } : {}) })) });
  }

  /**
   * Signs the agent in again: runs the login it advertised (its own program, see `isOwnLogin`) on this machine, shows what it prints, and
   * brings the session back when it worked. The caller checked that a person with the right may ask.
   */
  startLogin(methodId: string, by: string): void {
    const m = this.logins.find((x) => x.id === methodId);
    if (!m) throw new Error("this agent offers no such login (is the session's agent up to date?)");
    const provider = this.services.agentFor(this.agentId);
    const launch = provider?.launch({ cwd: this.cwd });
    if (!provider || !launch || !isOwnLogin(m, launch)) throw new Error("this login is not the agent's own program: it is not run");
    if (this.loginRun) throw new Error("a login is already running for this session");
    this.note("auth_login", { method: m.id, state: "started", by });
    let lines = 0;
    const run = runLogin(m, {
      env: { ...process.env, ...launch.env },
      cwd: this.cwd,
      onText: (text) => {
        if (lines++ < 60) this.note("auth_login", { method: m.id, state: "output", text: text.trim().slice(0, 600) });
      },
    });
    this.loginRun = run;
    void run.done.then(({ code }) => {
      this.loginRun = undefined;
      this.note("auth_login", { method: m.id, state: code === 0 ? "done" : "failed", ...(code === 0 ? {} : { text: code === null ? "the login could not be started or was stopped" : `exit code ${code}` }), by });
      if (code === 0 && this.state === "failed") {
        // a fresh agent process reads the new credentials; its session is resumed where it was
        this.kill();
        void this.resume().catch(() => {});
      }
    });
  }

  /** Records a human action in the session's log (review comment, delivery step, handoff decision…) so the audit timeline can tell who did what. */
  note<K extends NoteKind>(kind: K, data: EventData<K>): void {
    this.emit(kind, data);
  }

  /** Runs `fn` as one database transaction with the session's own writes (state written next to the entry that explains it). */
  atomically(fn: () => void): void {
    this.store.transaction(fn);
  }

  /** An admin merged although the checks were not green: the log says who, why, and what was not green. */
  noteCheckOverride(mount: string, reason: string, by: string, gate: GateOutcome): void {
    this.emit("check_override", { mount, reason, by, detail: describeGate(gate) });
  }

  /** Model, effort, permission mode… : whatever the agent lists in its config options. */
  async setConfigOption(configId: string, value: string | boolean): Promise<void> {
    if (!canChangeOptions(this.state)) {
      this.remember(configId, value); // saved at once: a restart during the turn keeps it
      this.pendingConfig.set(configId, value); // applied when the turn ends, before the next prompt
      return;
    }
    this.pendingConfig.delete(configId); // this later choice replaces one still waiting
    await this.resume();
    await this.applyConfig(configId, value);
    this.remember(configId, value); // once the agent took it
  }

  /** Changes asked during a turn, by config id (kept in memory: a daemon restart forgets them). */
  private pendingConfig = new Map<string, string | boolean>();

  /** The model goes first: what the other options offer depends on it. A change the agent refuses is reported, not retried. */
  private async applyPendingConfig(): Promise<void> {
    while (this.pendingConfig.size) {
      const configId = this.pendingConfig.has("model") ? "model" : this.pendingConfig.keys().next().value!;
      const value = this.pendingConfig.get(configId)!;
      this.pendingConfig.delete(configId);
      await this.applyConfig(configId, value).catch((err) => this.emit("error", { message: `could not change "${configId}": ${errMsg(err)}` }));
    }
  }

  private async applyConfig(configId: string, value: string | boolean): Promise<void> {
    if (!this.link || !this.acpSessionId) throw new Error("agent not ready");
    const res = await this.link.setConfigOption((typeof value === "boolean" ? { sessionId: this.acpSessionId, configId, type: "boolean", value } : { sessionId: this.acpSessionId, configId, value }) as never);
    this.emit("update", { sessionUpdate: "config_option_update", configOptions: (res as { configOptions: unknown }).configOptions });
    if (configId === "mode" && typeof value === "string") {
      this.emit("mode", { mode: value }, { mode: value });
    }
  }

  /** The account's usage limits, read through this session's agent. Empty when the agent has none. */
  async quotaStatus(): Promise<QuotaPoolInfo[]> {
    const q = this.services.agentFor(this.agentId)?.quota;
    if (!q || !this.link || !this.agentCaps || !q.supported(this.agentCaps)) return [];
    const res = await this.link.quotaStatus(q.statusMethod);
    return res.pools ?? [];
  }

  async cancel(): Promise<void> {
    if (!this.link || !this.acpSessionId) return;
    if (this.preparing) this.cancelAsked = true;
    for (const id of [...this.pending.keys()]) this.resolvePermission(id, null);
    await this.link.cancel(this.acpSessionId);
  }

  /** Tracked + untracked (not ignored) files of every worktree. Qualified `<repo>/<path>` when there are several. */
  listFiles(): Promise<CheckoutFiles> {
    return this.files.list();
  }
  searchFiles(o: SearchOpts) {
    return this.files.search(o);
  }
  readWorktreeFile(rel: string) {
    return this.files.read(rel);
  }
  /** One diff per repository, each against the commit its branch started from. */
  diff() {
    return this.files.diff();
  }
}

/**
 * The log is the truth, the row a copy: when they differ (a crash between the two writes, data from before they were written together),
 * the row is brought back in line with the log and the repair is said once.
 */
export function repairRow(row: SessionRow, events: SessionEvent[], store: Pick<Store, "sessions">): SessionRow {
  const f = foldSessionFacts(events);
  const patch: SessionRowPatch = {};
  if (f.title && f.title !== row.title) patch.title = f.title;
  if (f.mode && f.mode !== row.mode) patch.mode = f.mode;
  if (f.acpSessionId && f.acpSessionId !== row.acp_session_id) patch.acp_session_id = f.acpSessionId;
  // a session closed in the log stays closed even if its row never heard
  if (f.state === "closed" && row.state !== "closed") patch.state = "closed";
  if (!Object.keys(patch).length) return row;
  console.warn(`[${row.id}] the session row disagreed with its event log on ${Object.keys(patch).join(", ")}: repaired from the log`);
  store.sessions.updateSession(row.id, patch);
  return { ...row, ...patch };
}

function errMsg(err: unknown): string {
  return String(err instanceof Error ? err.message : err);
}
