import { randomBytes, randomUUID } from "node:crypto";
import type { ContractVersion, HandoffInfo } from "@maalem/protocol";
import { ToolError, safeEqual, type McpHandler, type McpTool } from "./mcp.js";
import { PANEL_KEYS } from "./preview-panels.js";
import { loopbackTarget } from "./preview.js";
import type { Session } from "./session.js";
import type { Store } from "./store.js";

const MAX_TEXT = 20_000;
const MAX_PENDING_PER_SESSION = 10;
const MAX_PEERS = 100;

export interface CoordHost {
  store: Store;
  session(id: string): Session | undefined;
  sessions(): Session[];
  taskTitle(taskId: string): string;
  /** Something changed that clients must see. */
  changed(what: { handoffs?: boolean; contractOf?: string; sessions?: boolean }): void;
  /** A reviewer session proposes a comment on the session it reviews; returns an error text, or undefined when it was recorded. */
  proposeComment(reviewer: Session, c: { path: string; line: number; side: "old" | "new"; lineText: string; text: string }): Promise<string | undefined>;
  /** Name of a workspace, to tell an agent which one a session belongs to. */
  workspaceName(id: string): string | undefined;
  /** May messages between two *linked* sessions of this workspace skip the human's approval? (setting `coordination.linkedDirect`) */
  directBetweenLinked(workspaceId: string | undefined): boolean;
  /** Daemon's loopback URL, e.g. http://127.0.0.1:4317 */
  baseUrl: string;
}

const REVIEW_TOOL: McpTool = {
  name: "review_comment",
  description:
    "Reviewer sessions only. Propose ONE review comment on a line of the diff you were given. A human reads it and accepts or dismisses it; nothing reaches the author agent before that. " +
    "Be specific and actionable (what is wrong, why, what to do), one issue per comment, and only comment on real problems: correctness, security, missing tests, unclear contracts.",
  inputSchema: {
    type: "object",
    properties: {
      path: { type: "string", description: "File path exactly as shown in the diff headers (with the repository prefix when the diff is split by repository)" },
      line: { type: "integer", description: "Line number: of the NEW file for added or context lines, of the OLD file for deleted lines" },
      side: { type: "string", enum: ["new", "old"], description: "old = a deleted line; new (default) = an added or unchanged line" },
      line_text: { type: "string", description: "The text of that line, copied from the diff without its +/- sign" },
      text: { type: "string", description: "The comment" },
    },
    required: ["path", "line", "line_text", "text"],
    additionalProperties: false,
  },
};

const PREVIEW_TOOL: McpTool = {
  name: "preview",
  description:
    "Drive the Preview panels the human watches beside this conversation. Call it with action \"show\" as soon as there is something for them to look at: " +
    "a web server you started (panel web, with its url), an HTTP API (api, with its base url), an Android emulator or device (android), a QEMU machine (qemu), " +
    "files, pictures or documents you produced (artifacts), running servers and containers (services), a shell (terminal). " +
    "Use action \"hide\" for a panel that is no longer of use. Panels with nothing to show are already hidden.",
  inputSchema: {
    type: "object",
    properties: {
      panel: { type: "string", enum: Object.keys(PANEL_KEYS) },
      action: { type: "string", enum: ["show", "hide"], description: "show (default) also brings the panel in front of the human" },
      url: { type: "string", description: "web and api only: a local address, such as http://127.0.0.1:3000/" },
    },
    required: ["panel"],
    additionalProperties: false,
  },
};

const TOOLS: McpTool[] = [
  PREVIEW_TOOL,
  {
    name: "peers",
    description:
      "List the other open sessions you can write to, in every workspace (id, title, repositories, state), yours first. Each line says how it relates to you: same task, a link a human made (continues / depends on / related), or the other workspace it belongs to. " +
      "Use the ids with send_message. Reviewer and closed sessions are not listed.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "send_message",
    description:
      "Send a message to another session (ids from peers, any workspace). Unless a human linked your two sessions and the workspace lets linked sessions talk directly, it is NOT delivered until the human approves it (they may edit it). " +
      "The other agent has none of your context: be specific (what changed, what you need from them, file and symbol names). Typical uses: announce an API decision, request a change on their side, report something they depend on.",
    inputSchema: {
      type: "object",
      properties: { to: { type: "string", description: "Session id from peers" }, text: { type: "string", description: "The message" } },
      required: ["to", "text"],
      additionalProperties: false,
    },
  },
  {
    name: "contract_get",
    description: "Read the task's shared contract (the agreed API shape, types and rules that all sessions of the task must respect). Returns its current version.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "contract_propose",
    description:
      "Propose a new version of the shared contract: pass the COMPLETE new text, not a patch, and a one-line summary of what changes. It only takes effect if the human approves it; the other sessions are then told. " +
      "Read the current contract first with contract_get.",
    inputSchema: {
      type: "object",
      properties: { content: { type: "string", description: "Complete new contract text" }, summary: { type: "string", description: "One line: what changes and why" } },
      required: ["content", "summary"],
      additionalProperties: false,
    },
  },
];

/**
 * What crosses between the sessions of a task. Agents can only *propose* (messages, contract versions); a human approves
 * each one, and only then does it reach another session's inbox or the contract.
 */
export class Coordinator implements McpHandler {
  readonly tools = [...TOOLS, REVIEW_TOOL];
  /** Unpredictable per run: a repository cannot guess it to impersonate our tools. */
  readonly serverName = `maalem_${randomBytes(4).toString("hex")}`;
  private tokens = new Map<string, string>();
  private delivering = new Set<string>();

  constructor(private host: CoordHost) {}

  // ---------- MCP access ----------

  /** The `mcpServers` entry handed to the agent of this session. */
  mcpServer(sessionId: string) {
    let token = this.tokens.get(sessionId);
    if (!token) this.tokens.set(sessionId, (token = randomBytes(24).toString("hex")));
    return {
      type: "http" as const,
      name: this.serverName,
      url: `${this.host.baseUrl}/mcp/${encodeURIComponent(sessionId)}`,
      headers: [{ name: "Authorization", value: `Bearer ${token}` }],
    };
  }

  authorize(sessionId: string, bearer: string): boolean {
    const t = this.tokens.get(sessionId);
    // The session may not be registered yet: its agent connects while the session is still being created.
    return !!t && safeEqual(t, bearer);
  }

  /**
   * Is this permission request a call of one of OUR tools? Decided on the tool's identity (the adapter's tool name, or the
   * title it derives from it), never on its arguments: an injected prompt could put our server name in another tool's input.
   */
  isOwnTool(params: { toolCall: { title?: string | null } }, toolName?: string): boolean {
    if (typeof toolName === "string") return toolName.startsWith(`mcp__${this.serverName}__`);
    return (params.toolCall.title ?? "").startsWith(`${this.serverName}: `);
  }

  forget(sessionId: string): void {
    this.tokens.delete(sessionId);
  }

  private label(s: Session): string {
    return `${s.title || "(untitled)"} [${s.mounts.map((m) => m.name).join("+")}]`;
  }

  async call(sessionId: string, tool: string, args: Record<string, unknown>): Promise<string> {
    const me = this.host.session(sessionId);
    if (!me) throw new ToolError("unknown session");
    const str = (k: string, max = MAX_TEXT) => {
      const v = args[k];
      if (typeof v !== "string" || !v.trim()) throw new ToolError(`"${k}" is required (non-empty text)`);
      if (v.length > max) throw new ToolError(`"${k}" is too long (max ${max} characters)`);
      return v;
    };
    if (tool === "review_comment") {
      if (!me.reviewOf) throw new ToolError("Only a reviewer session can use review_comment.");
      const line = args.line;
      if (typeof line !== "number" || !Number.isInteger(line) || line < 1) throw new ToolError('"line" must be a positive integer');
      const side = args.side === "old" ? "old" : "new";
      const err = await this.host.proposeComment(me, { path: str("path", 500), line, side, lineText: String(args.line_text ?? "").slice(0, 500), text: str("text", 4000) });
      if (err) throw new ToolError(err);
      return "Recorded: the human will triage it. Continue with the next finding, or finish when you have no more.";
    }
    if (me.reviewOf) throw new ToolError("A reviewer session only has review_comment: it reads the diff it was given and proposes comments.");
    if (tool === "preview") {
      const name = str("panel", 40);
      const panel = Object.hasOwn(PANEL_KEYS, name) ? PANEL_KEYS[name]! : undefined;
      if (!panel) throw new ToolError(`unknown panel; use one of ${Object.keys(PANEL_KEYS).join(", ")}`);
      const action = args.action === "hide" ? "hide" : "show";
      let url: string | undefined;
      if (action === "show" && args.url !== undefined && (name === "web" || name === "api")) {
        url = str("url", 2000);
        try {
          loopbackTarget(url, [Number(new URL(this.host.baseUrl).port)]);
        } catch {
          throw new ToolError('"url" must be a local http address (localhost or 127.0.0.1), other than Maalem');
        }
      }
      me.note("preview", { panel, action, ...(url ? { url } : {}) });
      return action === "show" ? `The human's Preview now offers the ${name} panel${url ? ` at ${url}` : ""}.` : `The ${name} panel is hidden.`;
    }
    const taskId = me.taskId;
    const needTask = (): string => {
      if (!taskId) throw new ToolError("This session is not attached to a task, so it has no shared contract. Ask the human to attach it to a task.");
      return taskId;
    };

    switch (tool) {
      case "peers": {
        const peers = this.reachable(me);
        if (!peers.length) return "No other open session yet.";
        const shown = peers.slice(0, MAX_PEERS);
        return shown.map((s) => `- id: ${s.id} | ${this.label(s)} | state: ${s.state}${this.relation(me, s)}`).join("\n") + (peers.length > shown.length ? `\n(${peers.length - shown.length} more not listed)` : "");
      }
      case "send_message": {
        const to = str("to", 100);
        const text = str("text");
        const peer = this.reachable(me).find((s) => s.id === to);
        if (!peer) throw new ToolError("Unknown recipient. Use the ids returned by peers (other open sessions).");
        if (this.isLinked(me, peer) && this.host.directBetweenLinked(me.workspaceId)) {
          // a human linked these two sessions and the workspace allows it: deliver now, and leave a trace on both
          me.note("message_sent", { to: peer.id, direct: true, text });
          peer.note("message_received", { from: me.id, direct: true });
          this.tell(peer, `Message from session "${this.label(me)}" (the two sessions are linked, so it was delivered directly):\n\n${text}`, me.id);
          return `Delivered to ${this.label(peer)} (your sessions are linked).`;
        }
        this.guardPending(me.id);
        this.propose({ ...(taskId ? { taskId } : {}), ...(me.workspaceId ? { workspaceId: me.workspaceId } : {}), kind: "message", from: me.id, to: peer.id, text, summary: "" });
        return `Queued: the human must approve this message before ${this.label(peer)} receives it. Do not wait for it; carry on with your work.`;
      }
      case "contract_get": {
        const taskId = needTask();
        const v = this.host.store.coordination.contractVersions(taskId).at(-1);
        if (!v) return "No contract yet for this task (version 0). You may propose one with contract_propose.";
        return `Contract version ${v.version} (by ${v.author}${v.summary ? `, ${v.summary}` : ""}):\n\n${v.content}`;
      }
      case "contract_propose": {
        const taskId = needTask();
        const content = str("content", 100_000);
        const summary = str("summary", 500);
        this.guardPending(me.id);
        const base = this.host.store.coordination.contractVersions(taskId).at(-1)?.version ?? 0;
        this.propose({ taskId, kind: "contract", from: me.id, text: content, summary, baseVersion: base });
        return `Queued: the human must approve this contract proposal (based on version ${base}). Carry on; the contract changes only if approved.`;
      }
      default:
        throw new ToolError(`unknown tool ${tool}`);
    }
  }

  /** Open sessions this one may write to, in any workspace: its own workspace first, then the others. */
  private reachable(me: Session): Session[] {
    const home = (s: Session) => (s.workspaceId ?? "") === (me.workspaceId ?? "");
    return this.host.sessions().filter((s) => s.id !== me.id && s.state !== "closed" && !s.reviewOf).sort((a, b) => Number(home(b)) - Number(home(a)));
  }
  private linkOf(a: Session, b: Session) {
    return this.host.store.governance.listLinks().find((l) => l.from.kind === "maalem" && l.to.kind === "maalem" && ((l.from.id === a.id && l.to.id === b.id) || (l.from.id === b.id && l.to.id === a.id)));
  }
  private isLinked = (a: Session, b: Session) => !!this.linkOf(a, b);
  /** How `s` relates to the asking session, as text for the agent: same task, and/or the kind of link a human made. */
  private relation(me: Session, s: Session): string {
    const parts: string[] = [];
    if ((s.workspaceId ?? "") !== (me.workspaceId ?? "")) parts.push(`other workspace: ${(s.workspaceId && this.host.workspaceName(s.workspaceId)) || "none"}`);
    if (me.taskId && s.taskId === me.taskId) parts.push("same task");
    const l = this.linkOf(me, s);
    if (l) {
      const mine = l.from.kind === "maalem" && l.from.id === me.id;
      parts.push(l.kind === "related" ? "linked: related" : mine ? `linked: you ${l.kind === "continues" ? "continue" : "depend on"} it` : `linked: it ${l.kind === "continues" ? "continues" : "depends on"} you`);
    }
    return parts.length ? ` | ${parts.join(", ")}` : "";
  }

  private guardPending(sessionId: string): void {
    if (this.host.store.coordination.pendingHandoffCount(sessionId) >= MAX_PENDING_PER_SESSION) {
      throw new ToolError("Too many proposals are already waiting for the human. Wait for a decision before sending more.");
    }
  }

  private propose(h: Omit<HandoffInfo, "id" | "status" | "createdAt">): void {
    this.host.store.coordination.insertHandoff({ ...h, id: randomUUID().slice(0, 8), status: "pending", createdAt: Date.now() });
    this.host.changed({ handoffs: true });
  }

  // ---------- human decisions ----------

  /** `audit` writes the log entry of the decision; it runs in the same transaction as the table write, so the two cannot disagree. */
  decide(id: string, decision: "approve" | "reject", editedText?: string, reason?: string, by?: string, audit?: (h: HandoffInfo) => void): void {
    const h = this.host.store.coordination.getHandoff(id);
    if (!h) throw new Error(`unknown handoff ${id}`);
    if (h.status !== "pending") throw new Error("this proposal was already decided");
    const text = editedText?.trim() ? editedText : undefined;
    if (text && text.length > (h.kind === "contract" ? 100_000 : MAX_TEXT)) throw new Error("text too long");
    const sender = this.host.session(h.from);

    if (decision === "reject") {
      this.host.store.transaction(() => {
        if (!this.host.store.coordination.decideHandoff(id, "rejected", undefined, reason, by)) throw new Error("this proposal was already decided");
        audit?.(h);
      });
      if (sender) this.tell(sender, `The human rejected your ${h.kind === "contract" ? "contract proposal" : `message to "${this.titleOf(h.to)}"`}${reason ? `: ${reason}` : "."} Nothing was sent.`, "human");
    } else {
      this.host.store.transaction(() => {
        if (!this.host.store.coordination.decideHandoff(id, "approved", text, undefined, by)) throw new Error("this proposal was already decided");
        audit?.(h);
      });
      const final = text ?? h.text;
      if (h.kind === "message") {
        const to = h.to && this.host.session(h.to);
        if (to) this.tell(to, `Message from session "${sender ? this.label(sender) : h.from}" (approved by the human):\n\n${final}`, h.from);
      } else {
        if (!h.taskId) throw new Error("a contract proposal needs a task");
        const v = this.host.store.coordination.addContractVersion(h.taskId, final, h.from, h.summary);
        this.host.changed({ contractOf: h.taskId });
        this.announceContract(h.taskId, v, h.from);
        if (sender) this.tell(sender, `Your contract proposal was approved as version ${v.version}.`, "human");
      }
    }
    this.host.changed({ handoffs: true, sessions: true });
  }

  /** The human edits the contract directly: always a new version, never a rewrite. */
  saveContract(taskId: string, content: string, summary: string, notify: boolean, by?: string): ContractVersion {
    const v = this.host.store.coordination.addContractVersion(taskId, content, by ? `user:${by}` : "human", summary);
    this.host.changed({ contractOf: taskId });
    if (notify) this.announceContract(taskId, v, "human");
    return v;
  }

  private announceContract(taskId: string, v: ContractVersion, author: string): void {
    for (const s of this.host.sessions()) {
      if (s.taskId !== taskId || s.state === "closed" || s.id === author) continue;
      this.tell(s, `The shared contract of task "${this.host.taskTitle(taskId)}" is now version ${v.version}${v.summary ? ` (${v.summary})` : ""}. Read it with contract_get and adapt your work if needed.`, "contract");
    }
  }

  private titleOf(id?: string): string {
    const s = id ? this.host.session(id) : undefined;
    return s ? this.label(s) : (id ?? "?");
  }

  // ---------- delivery ----------

  /** Queue text for a session (persisted) and deliver it as soon as the session can take a prompt. */
  private tell(s: Session, text: string, source: string): void {
    this.host.store.coordination.addInbox(randomUUID().slice(0, 8), s.id, text, source);
    void this.deliver(s);
  }

  /** Hand every queued message to the session as one prompt, if it is free. Idle or suspended only (never interrupts a turn). */
  async deliver(s: Session): Promise<void> {
    if (this.delivering.has(s.id) || (s.state !== "idle" && s.state !== "suspended")) return;
    const items = this.host.store.coordination.pendingInbox(s.id);
    if (!items.length) return;
    this.delivering.add(s.id);
    try {
      const text = items.length === 1 ? items[0]!.text : items.map((i, n) => `(${n + 1}/${items.length}) ${i.text}`).join("\n\n---\n\n");
      await s.prompt(text, () => {
        this.delivering.delete(s.id); // the turn is running: later messages wait for the next idle
        this.host.store.coordination.markInboxDelivered(items.map((i) => i.id));
        this.host.changed({ sessions: true });
      });
    } catch (err) {
      console.error(`[${s.id}] could not deliver inbox:`, err instanceof Error ? err.message : err);
    } finally {
      this.delivering.delete(s.id);
    }
  }
}
