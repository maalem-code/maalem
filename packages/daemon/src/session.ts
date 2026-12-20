import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, rmdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable, Writable } from "node:stream";
import * as acp from "@agentclientprotocol/sdk/unstable";
import type { AgentProvider } from "@maalem/ext-api";
import { DEFAULT_AGENT, applyQueueEvent, describeGate, foldSessionFacts, type EventData, type EventKind, type NoteKind, type CheckDef, type GateOutcome, type ApprovalRule, foldPromptQueue, MAX_QUEUED_PROMPTS, type MountInfo, type QueuedPrompt, type QuotaPoolInfo, type RepoInfo, type SessionEvent, type SessionState, type SessionSummary } from "@maalem/protocol";
import type { CheckoutFiles } from "./browse.js";
import type { SearchOpts } from "./search.js";
import { spawnAgent } from "./agent-process.js";
import { decidePermission } from "./permission-policy.js";
import { WorktreeFiles, type Mount } from "./worktree-files.js";
import { runCommand } from "./checks.js";
import { createWorktree, removeWorktree } from "./git.js";
import type { SessionRow, SessionRowPatch, Store } from "./store.js";

type McpServerConfig = acp.NewSessionRequest["mcpServers"][number];

/** Shallow-recursive merge of capability objects. */
function mergeCaps(a: Record<string, unknown>, b?: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...a };
  for (const [k, v] of Object.entries(b ?? {})) {
    const cur = out[k];
    out[k] = cur && v && typeof cur === "object" && typeof v === "object" ? mergeCaps(cur as Record<string, unknown>, v as Record<string, unknown>) : v;
  }
  return out;
}

export type { Mount };

interface PendingPermission {
  resolve: (r: acp.RequestPermissionResponse) => void;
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
  /** Whether a permission request is one of our own coordination tools (their real gate is the human handoff approval). */
  /** `toolName`: the agent's name for the tool, as its provider reads it. */
  isOwnTool?(params: acp.RequestPermissionRequest, toolName?: string): boolean;
}

/**
 * One session = one git worktree + (while running) one ACP agent process.
 *
 * The daemon is the ACP *client*: it answers permission and fs requests and mirrors everything the
 * agent says into an append-only event log. Both the session row and the log live in SQLite, so a
 * session outlives the daemon and the agent process: after a restart it comes back `suspended`,
 * and `resume()` restarts the agent and restores its context with `session/resume`.
 */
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

  private listeners = new Set<(e: SessionEvent) => void>();
  private stateListeners = new Set<() => void>();
  private pending = new Map<string, PendingPermission>();
  private child?: ChildProcessWithoutNullStreams;
  private conn?: acp.ClientConnection;
  private acpSessionId?: string;
  private agentCaps?: acp.AgentCapabilities;
  private expectedExit = false;
  private replaying = false; // true while `session/load` re-sends history we already have
  private deleted = false;
  private resuming?: Promise<void>;

  private readonly files: WorktreeFiles;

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
  }

  /**
   * New session over one or several registered repositories: one worktree + branch per repo, then the agent.
   * One repo: the agent runs inside its worktree. Several: in a folder holding one worktree per repo
   * (`<data>/sessions/<id>/<repoName>`), so paths are `<repoName>/<path>`.
   */
  static async create(repos: RepoInfo[], store: Store, services: SessionServices, taskId?: string, createdBy?: string, workspaceId?: string, agentId = DEFAULT_AGENT, raceId?: string, reviewOf?: string, adopt?: string): Promise<Session> {
    if (!repos.length) throw new Error("a session needs at least one repository");
    const id = randomUUID().slice(0, 8);
    const multi = repos.length > 1;
    const sessionDir = path.join(store.dataDir, "sessions", id);
    const made: Mount[] = [];
    try {
      for (const r of repos) {
        const wt = await createWorktree(r.path, id, multi ? path.join(sessionDir, r.name) : undefined);
        made.push({ ...wt, name: r.name, repoId: r.id });
      }
    } catch (err) {
      for (const m of made) await removeWorktree(m).catch(() => {});
      await rmdir(sessionDir).catch(() => {});
      throw err;
    }
    const first = made[0]!;
    const now = Date.now();
    let acpSessionId: string | null = null;
    if (adopt) {
      // resume a session the agent kept outside Maalem: its provider makes it findable from the new working directory
      try {
        const history = services.agentFor(agentId)?.history;
        if (!history) throw new Error(`the agent "${agentId}" cannot adopt sessions`);
        acpSessionId = await history.prepare(adopt, multi ? sessionDir : first.dir);
      } catch (err) {
        for (const m of made) await removeWorktree(m).catch(() => {});
        await rmdir(sessionDir).catch(() => {});
        throw err;
      }
    }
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
      // nothing was recorded: do not leave the worktrees behind
      for (const m of made) await removeWorktree(m).catch(() => {});
      await rmdir(sessionDir).catch(() => {});
      throw err;
    }
    const s = new Session(store, services, { row, events: [] });
    if (adopt) s.emit("adopted", { agent: agentId, externalId: adopt });
    s.emit("worktree", { cwd: s.cwd, mounts: s.mounts.map((m) => ({ name: m.name, dir: m.dir, branch: m.branch, base: m.base })) });
    try {
      await s.launch();
      await s.openAgentSession();
      s.setState("idle");
    } catch (err) {
      s.kill();
      s.emit("error", { message: errMsg(err) });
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
    if (row.state === "working" || row.state === "waiting-approval" || row.state === "starting") {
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
    if (this.state === s) return;
    this.state = s;
    this.emit("state", { state: s }, { state: s });
    for (const l of this.stateListeners) l();
  }

  summary(): SessionSummary {
    return {
      id: this.id,
      state: this.state,
      title: this.title || "(sans titre)",
      taskId: this.taskId,
      ...(this.workspaceId ? { workspaceId: this.workspaceId } : {}),
      ...(this.raceId ? { raceId: this.raceId } : {}),
      ...(this.reviewOf ? { reviewOf: this.reviewOf } : {}),
      agent: this.agentId,
      mounts: this.mountInfos(),
      cwd: this.cwd,
      createdAt: this.createdAt,
      ...(this.createdBy ? { createdBy: this.createdBy } : {}),
      queued: this.queued.length,
      pendingApprovals: this.pending.size,
      inboxPending: this.store.coordination.pendingInbox(this.id).length,
      lastSeq: this.events[this.events.length - 1]?.seq ?? 0,
      resumable: (this.state === "suspended" || this.state === "failed") && this.mounts.every((m) => existsSync(m.dir)),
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

  /** Spawn the adapter and run `initialize`. */
  private async launch(): Promise<void> {
    this.expectedExit = false;
    const provider = this.services.agentFor(this.agentId);
    if (!provider) throw new Error(`agent "${this.agentId}" is not available (is its extension enabled?)`);
    const { child, confinement } = spawnAgent({ provider, cwd: this.cwd, mounts: this.mounts, confinement: this.services.confinementMode?.(this) ?? "off", dataDir: this.services.dataDir });
    this.emit("confinement", confinement);
    this.child = child;
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => this.emit("agent_log", { text: chunk }));
    child.on("exit", (code, signal) => {
      if (this.child !== child) return; // a newer process replaced this one
      this.child = undefined;
      this.conn = undefined;
      this.emit("agent_exit", { code, signal });
      this.dropPending("agent exited");
      if (!this.expectedExit && this.state !== "closed" && this.state !== "suspended") this.setState("failed");
    });

    let app = acp
      .client({ name: "maalem" })
      .onNotification(acp.methods.client.session.update, ({ params }) => {
        if (this.replaying) return; // history we already stored
        const { name, parentId } = provider.toolMeta?.((params.update as { _meta?: unknown })._meta) ?? {};
        this.emit("update", { ...params.update, ...(name ? { toolName: name } : {}), ...(parentId ? { parentToolCallId: parentId } : {}) });
        this.adoptAgentTitle(params.update);
      });
    // agents that push their account quota bring their own (unstable, custom) notification
    if (provider.quota) {
      app = app.onNotification<{ pools?: QuotaPoolInfo[] }>(provider.quota.updateMethod, (raw) => (raw ?? {}) as { pools?: QuotaPoolInfo[] }, ({ params }) => {
        if (params.pools) this.services.onQuota?.(params.pools);
      });
    }
    app = app
      .onRequest(acp.methods.client.session.requestPermission, ({ params }) => this.askPermission(params))
      .onRequest(acp.methods.client.fs.readTextFile, async ({ params }) => {
        const p = this.files.scoped(params.path);
        let content = await readFile(p, "utf8");
        if (params.line || params.limit) {
          const lines = content.split("\n");
          const start = Math.max(0, (params.line ?? 1) - 1);
          content = lines.slice(start, params.limit ? start + params.limit : undefined).join("\n");
        }
        return { content };
      })
      .onRequest(acp.methods.client.fs.writeTextFile, async ({ params }) => {
        const p = this.files.scoped(params.path);
        await mkdir(path.dirname(p), { recursive: true });
        await writeFile(p, params.content, "utf8");
        this.emit("fs_write", { path: p });
        return {};
      });

    const stream = acp.ndJsonStream(
      Writable.toWeb(child.stdin) as unknown as WritableStream<Uint8Array>,
      Readable.toWeb(child.stdout) as unknown as ReadableStream<Uint8Array>,
    );
    this.conn = app.connect(stream);

    const init = await this.conn.agent.request(acp.methods.agent.initialize, {
      protocolVersion: acp.PROTOCOL_VERSION,
      // what this client can do, plus whatever the agent's provider asks for (e.g. prompt suggestions)
      clientCapabilities: mergeCaps({ fs: { readTextFile: true, writeTextFile: true } }, provider.clientCapabilities) as acp.ClientCapabilities,
      clientInfo: { name: "maalem", version: "0.0.0" },
    });
    this.agentCaps = init.agentCapabilities ?? undefined;
    this.emit("initialized", { agentInfo: init.agentInfo, agentCapabilities: init.agentCapabilities, authMethods: init.authMethods });
  }

  /** Attach to the agent-side session: restore it if we know it, otherwise create it. */
  private async openAgentSession(): Promise<void> {
    const agent = this.conn!.agent;
    const cwd = this.cwd;
    let modes: acp.SessionModeState | null | undefined;
    let configOptions: unknown;

    if (this.acpSessionId) {
      try {
        if (this.agentCaps?.sessionCapabilities?.resume) {
          // Restores the agent's context without replaying the conversation to us.
          const r = await agent.request(acp.methods.agent.session.resume, { sessionId: this.acpSessionId, cwd, mcpServers: this.mcpServers() });
          modes = r.modes;
          configOptions = (r as { configOptions?: unknown }).configOptions;
          this.emit("session_resumed", { acpSessionId: this.acpSessionId, via: "resume", configOptions: configOptions ?? null });
        } else if (this.agentCaps?.loadSession) {
          this.replaying = true;
          try {
            const r = await agent.request(acp.methods.agent.session.load, { sessionId: this.acpSessionId, cwd, mcpServers: this.mcpServers() });
            modes = r?.modes;
            configOptions = (r as { configOptions?: unknown } | undefined)?.configOptions;
          } finally {
            this.replaying = false;
          }
          this.emit("session_resumed", { acpSessionId: this.acpSessionId, via: "load", configOptions: configOptions ?? null });
        } else {
          throw new Error("agent cannot resume sessions");
        }
        await this.applyMode(modes);
        return;
      } catch (err) {
        // e.g. the agent's own transcript was purged. Keep the worktree, start a fresh agent session.
        this.emit("context_lost", { message: errMsg(err), previous: this.acpSessionId });
      }
    }

    const created = await agent.request(acp.methods.agent.session.new, { cwd, mcpServers: this.mcpServers() });
    this.acpSessionId = created.sessionId;
    this.emit("session_created", { acpSessionId: created.sessionId, modes: created.modes ?? null, configOptions: (created as { configOptions?: unknown }).configOptions ?? null }, { acp_session_id: created.sessionId });
    await this.applyMode(created.modes);
  }

  /** Our coordination tools, offered only when the agent can reach HTTP MCP servers and the session belongs to a task. */
  private mcpServers(): McpServerConfig[] {
    if (!this.services.mcpServersFor || !this.agentCaps?.mcpCapabilities?.http) return [];
    return this.services.mcpServersFor(this.id);
  }

  /** The adapter may start permissive (Claude's is "auto"). Maalem is about control: default to manual. */
  private async applyMode(modes: acp.SessionModeState | null | undefined): Promise<void> {
    const wanted = process.env.MAALEM_MODE ?? "default";
    const available = modes?.availableModes?.map((m) => m.id) ?? [];
    let mode = modes?.currentModeId;
    if (mode !== wanted && available.includes(wanted)) {
      await this.conn!.agent.request(acp.methods.agent.session.setMode, { sessionId: this.acpSessionId!, modeId: wanted });
      mode = wanted;
    }
    this.emit("mode", { mode }, mode ? { mode } : undefined);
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
      this.pending.set(id, { resolve });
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
    this.conn?.close();
    // forget the connection now: the process exit event comes later, and until then `resume()` would think the agent is still there
    this.conn = undefined;
    this.child?.kill("SIGTERM");
  }

  /** Restart the agent and restore its context. No-op if it is already running. */
  resume(): Promise<void> {
    if (this.state === "closed") return Promise.reject(new Error("session is closed"));
    if (this.conn) return Promise.resolve();
    this.resuming ??= (async () => {
      try {
        for (const m of this.mounts) if (!existsSync(m.dir)) throw new Error(`worktree is missing: ${m.dir}`);
        this.setState("starting");
        await this.launch();
        await this.openAgentSession();
        this.setState("idle");
      } catch (err) {
        this.kill();
        this.emit("error", { message: errMsg(err) });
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
    const active = this.state === "idle" || this.state === "working" || this.state === "waiting-approval";
    if (this.state === "working" || this.state === "waiting-approval") {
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
      for (const m of this.mounts) await removeWorktree(m);
      if (this.cwd !== this.mounts[0]?.dir) await rmdir(this.cwd).catch(() => {}); // multi-repo folder; only if empty
      this.deleted = true;
      this.store.sessions.deleteSession(this.id);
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
    if (this.turnClaimed || this.state === "working" || this.state === "waiting-approval") throw new Error("a turn is already running");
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

  /** Wakes the agent if needed and records the prompt; ends with the session `working` and the claim released. */
  private async startTurn(text: string, onAccepted?: () => void, by?: string): Promise<void> {
    await this.resume(); // transparently restarts a suspended/failed session
    if (!this.conn || !this.acpSessionId) throw new Error("agent not ready");
    if (!this.title) {
      this.setTitle(text.slice(0, 80), "prompt");
    }
    this.emit("user_prompt", by ? { text, by } : { text });
    onAccepted?.();
    this.turnClaimed = false;
    this.setState("working");
    const conn = this.conn;
    const sessionId = this.acpSessionId;
    this.turnRequest = (async () => conn.agent.request(acp.methods.agent.session.prompt, { sessionId, prompt: [{ type: "text", text }] }))();
    this.turnRequest.catch(() => {}); // handled in finishTurn
  }

  private async finishTurn(): Promise<void> {
    try {
      // tokens of the turn: `usage` on the response, and the adapter's per-model tally in `_meta.quota`
      const res = (await this.turnRequest) as { stopReason?: string; usage?: unknown; _meta?: { quota?: unknown } | null };
      const r = res;
      this.emit("turn_end", { stopReason: res.stopReason, usage: r.usage ?? null, quota: r._meta?.quota ?? null });
      this.setState("idle");
    } catch (err) {
      if (this.expectedExit) return; // we stopped the agent on purpose (suspend / close)
      this.emit("error", { message: errMsg(err) });
      this.setState("failed");
    }
  }

  /**
   * What the human types: sent now if the agent is free and nothing is waiting, otherwise queued (and sent, in order,
   * as soon as the agent is idle: see `drainQueue`). Resolves once the prompt is sent or queued.
   */
  async submit(text: string, by?: string): Promise<void> {
    const busy = this.turnClaimed || this.state === "working" || this.state === "waiting-approval" || this.state === "starting";
    if (!busy && this.queued.length === 0) return this.prompt(text, undefined, by);
    if (this.state === "closed") throw new Error("session is closed");
    if (this.queued.length >= MAX_QUEUED_PROMPTS) throw new Error(`too many queued prompts (${MAX_QUEUED_PROMPTS})`);
    this.emit("prompt_queued", { id: randomUUID(), text, ...(by ? { by } : {}) });
    if (this.state === "suspended" || this.state === "failed") void this.resume().catch(() => {}); // idle again => the queue drains (see app.track)
    else this.drainQueue(); // the agent may be idle with older prompts waiting
  }

  /** Sends the first queued prompt if the agent is idle. Returns whether a turn was started. */
  drainQueue(): boolean {
    const next = this.queued[0];
    if (!next || this.turnClaimed || this.state !== "idle" || this.services.budgetBlock?.(this)) return false; // over budget: the queue waits for a raised budget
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
    if (this.state === "working" || this.state === "waiting-approval") throw new Error("wait for the current turn to end (or interrupt it) before changing options");
    await this.resume();
    if (!this.conn || !this.acpSessionId) throw new Error("agent not ready");
    const res = await this.conn.agent.request(
      acp.methods.agent.session.setConfigOption,
      (typeof value === "boolean" ? { sessionId: this.acpSessionId, configId, type: "boolean", value } : { sessionId: this.acpSessionId, configId, value }) as never,
    );
    this.emit("update", { sessionUpdate: "config_option_update", configOptions: (res as { configOptions: unknown }).configOptions });
    if (configId === "mode" && typeof value === "string") {
      this.emit("mode", { mode: value }, { mode: value });
    }
  }

  /** The account's usage limits, read through this session's agent. Empty when the agent has none. */
  async quotaStatus(): Promise<QuotaPoolInfo[]> {
    const q = this.services.agentFor(this.agentId)?.quota;
    if (!q || !this.conn || !this.agentCaps || !q.supported(this.agentCaps)) return [];
    const res = await this.conn.agent.request<{ pools?: QuotaPoolInfo[] }>(q.statusMethod, {});
    return res.pools ?? [];
  }

  async cancel(): Promise<void> {
    if (!this.conn || !this.acpSessionId) return;
    for (const id of [...this.pending.keys()]) this.resolvePermission(id, null);
    await this.conn.agent.notify(acp.methods.agent.session.cancel, { sessionId: this.acpSessionId });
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
