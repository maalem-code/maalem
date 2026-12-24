import type { ClientMessage, ContractVersion, DeliveryItem, SessionLink, ExtensionSummary, AgentSummary, HandoffInfo, RepoInfo, ReviewComment, ServerMessage, SessionEvent, SessionSummary, TaskInfo, UserInfo, WorkspaceInfo, ApprovalRule, CheckDef, Recipe } from "../../packages/protocol/src/index.js";
import WebSocket from "ws";

type Msg<T extends ServerMessage["t"]> = Extract<ServerMessage, { t: T }>;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type LooseEvent = Omit<SessionEvent, "data"> & { data: Record<string, any> };

/**
 * A page of the e2e scripts: a WebSocket to a daemon that folds the server's messages into typed state (the same shapes the UI has),
 * so the scripts never need `any`. Add a field here when a script needs another message's state.
 */
export class Wire {
  ws: WebSocket;
  me?: UserInfo;
  users: UserInfo[] = [];
  sessions: SessionSummary[] = [];
  /** Event payloads are plain JSON by design (old logs may lack fields), so scripts read them loosely. */
  events: Record<string, LooseEvent[]> = {};
  comments: Record<string, ReviewComment[]> = {};
  handoffs: HandoffInfo[] = [];
  links: SessionLink[] = [];
  /** The last `history` message (Claude sessions kept outside Maalem). */
  history?: Msg<"history">;
  recipes: Recipe[] = [];
  tasks: TaskInfo[] = [];
  workspaces: WorkspaceInfo[] = [];
  rules: ApprovalRule[] = [];
  checks: CheckDef[] = [];
  repos: RepoInfo[] = [];
  extensions?: { list: ExtensionSummary[]; agents: AgentSummary[] };
  diffs: Record<string, string> = {};
  /** The same diff per mount (`diffs` is the parts joined). */
  diffParts: Record<string, Msg<"diff">["parts"]> = {};
  files: Record<string, string[]> = {};
  changedFiles: Record<string, Record<string, string>> = {};
  /** File contents by `<session>\0<path>`. */
  contents: Record<string, string> = {};
  contracts: Record<string, ContractVersion[]> = {};
  delivery: Record<string, DeliveryItem[] | undefined> = {};
  dirs?: Msg<"dir_list">;
  repoFiles?: Msg<"repo_files">;
  repoFile?: Msg<"repo_file">;
  previews: Record<string, Msg<"preview">> = {};
  quota?: Msg<"quota">["pools"];
  logs: Msg<"container_logs">[] = [];
  specs: Msg<"api_spec">[] = [];
  responses: Record<string, Msg<"api_response">> = {};
  /** Every `user_token` message received, in order (a token is shown once). */
  tokens: Extract<ServerMessage, { t: "user_token" }>[] = [];
  /** The last token issued to this page. */
  issued = "";
  errors: string[] = [];
  closeCode?: number;
  /** A hook for scripts that answer events (permissions) as they arrive. */
  onMessage?: (m: ServerMessage) => void;

  constructor(o: { port: number; token?: string; cookie?: string; origin?: string }) {
    const headers: Record<string, string> = {};
    if (o.token) headers.authorization = `Bearer ${o.token}`;
    if (o.cookie) headers.cookie = o.cookie;
    if (o.origin) headers.origin = o.origin;
    this.ws = new WebSocket(`ws://127.0.0.1:${o.port}/ws`, { headers });
    this.ws.on("message", (raw) => {
      const m = JSON.parse(String(raw)) as ServerMessage;
      this.fold(m);
      this.onMessage?.(m);
    });
    this.ws.on("close", (code) => (this.closeCode = code));
  }

  private fold(m: ServerMessage) {
    switch (m.t) {
      case "me": this.me = m.user; break;
      case "users": this.users = m.list; break;
      case "sessions": this.sessions = m.list; break;
      case "comments": this.comments[m.session] = m.list; break;
      case "handoffs": this.handoffs = m.list; break;
      case "links": this.links = m.list; break;
      case "history": this.history = m; break;
      case "recipes": this.recipes = m.list; break;
      case "tasks": this.tasks = m.list; break;
      case "workspaces": this.workspaces = m.list; break;
      case "rules": this.rules = m.list; break;
      case "checks": this.checks = m.list; break;
      case "repos": this.repos = m.list; break;
      case "extensions": this.extensions = { list: m.list, agents: m.agents }; break;
      case "diff": this.diffs[m.session] = m.parts.map((p: { diff: string }) => p.diff).join(""); this.diffParts[m.session] = m.parts; break;
      case "files": this.files[m.session] = (m.files ?? this.files[m.session] ?? []); this.changedFiles[m.session] = m.changed ?? {}; break;
      case "file": this.contents[`${m.session}\0${m.path}`] = m.content; break;
      case "contract": this.contracts[m.taskId] = m.versions; break;
      case "delivery": this.delivery[m.taskId] = m.items; break;
      case "user_token": this.tokens.push(m); this.issued = m.token; break;
      case "dir_list": this.dirs = m; break;
      case "repo_files": this.repoFiles = m; break;
      case "repo_file": this.repoFile = m; break;
      case "preview": this.previews[m.session] = m; break;
      case "quota": this.quota = m.pools; break;
      case "container_logs": this.logs.push(m); break;
      case "api_spec": this.specs.push(m); break;
      case "api_response": this.responses[m.id] = m; break;
      case "error": this.errors.push(m.message); break;
      case "events": (this.events[m.session] ??= []).push(...(m.list as LooseEvent[])); break;
      case "event": (this.events[m.session] ??= []).push(m.ev as LooseEvent); break;
      default: break;
    }
  }

  /** Resolves true when the socket opens, false when the daemon refuses it. */
  opened(): Promise<boolean> {
    return new Promise<boolean>((r) => {
      this.ws.once("open", () => r(true));
      this.ws.once("unexpected-response", () => r(false));
      this.ws.once("error", () => r(false));
    });
  }
  send = (m: ClientMessage | { t: string; [k: string]: unknown }) => this.ws.send(JSON.stringify(m));
  async until(what: string, pred: () => boolean, ms = 20_000): Promise<void> {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (pred()) return;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error(`timeout waiting for: ${what}`);
  }
  /** Same as `until` (the name the auth script used). */
  waitFor = (what: string, pred: () => boolean, ms = 30_000) => this.until(what, pred, ms);
  session = (id: string) => this.sessions.find((s) => s.id === id);
  eventsOf = (id: string) => this.events[id] ?? [];
  turnEnds = (id: string) => this.eventsOf(id).filter((e) => e.kind === "turn_end").length;
}

/** Narrows a lookup a script has just waited for: fails with a clear message instead of a TypeError later. */
export function need<T>(x: T | undefined | null, what = "value"): T {
  if (x === undefined || x === null) throw new Error(`expected ${what}`);
  return x;
}
