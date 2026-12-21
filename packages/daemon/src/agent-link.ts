import { Readable, Writable } from "node:stream";
import * as acp from "@agentclientprotocol/sdk/unstable";
import type { AgentProvider } from "@maalem/ext-api";
import type { QuotaPoolInfo } from "@maalem/protocol";
import { spawnAgent, type AgentProcess } from "./agent-process.js";
import type { Mount } from "./worktree-files.js";

/**
 * The daemon's view of one running agent: the few ACP requests a session makes. `Session` talks to this and never to a process or an
 * ACP connection, so its state machine can be tested with an in-memory agent (`AgentLauncher` in `SessionServices`).
 */
export interface AgentLink {
  initialize(params: acp.InitializeRequest): Promise<acp.InitializeResponse>;
  newSession(params: acp.NewSessionRequest): Promise<acp.NewSessionResponse>;
  /** `session/resume`: restores the agent's context without replaying the conversation. */
  resumeSession(params: acp.ResumeSessionRequest): Promise<acp.ResumeSessionResponse>;
  /** `session/load`: restores it by replaying the conversation as updates (the session ignores them while it waits). */
  loadSession(params: acp.LoadSessionRequest): Promise<acp.LoadSessionResponse | undefined>;
  setMode(params: acp.SetSessionModeRequest): Promise<unknown>;
  setConfigOption(params: acp.SetSessionConfigOptionRequest): Promise<{ configOptions?: unknown }>;
  /** Resolves when the turn ends. */
  prompt(params: acp.PromptRequest): Promise<{ stopReason?: string; usage?: unknown; _meta?: { quota?: unknown } | null }>;
  cancel(sessionId: string): Promise<void>;
  /** The provider's own quota request (`provider.quota.statusMethod`). */
  quotaStatus(method: string): Promise<{ pools?: QuotaPoolInfo[] }>;
  /** Stops talking to the agent and stops the agent (its exit is still reported through `exited`). */
  close(): void;
}

/** What the agent can ask of the daemon: the session answers. */
export interface ClientSide {
  update(params: acp.SessionNotification): void;
  permission(params: acp.RequestPermissionRequest): Promise<acp.RequestPermissionResponse>;
  readTextFile(params: acp.ReadTextFileRequest): Promise<acp.ReadTextFileResponse>;
  writeTextFile(params: acp.WriteTextFileRequest): Promise<acp.WriteTextFileResponse>;
  /** Account quota the agent pushes. */
  quota(pools: QuotaPoolInfo[]): void;
}

export interface LaunchOptions {
  provider: AgentProvider;
  cwd: string;
  mounts: readonly Mount[];
  confinement: "off" | "files";
  dataDir: string;
  client: ClientSide;
  /** A line of the agent's own log (its stderr). */
  log(text: string): void;
  /** The agent is gone (also after `close()`: the session decides whether that was expected). */
  exited(code: number | null, signal: string | null): void;
}

export interface LaunchedAgent {
  link: AgentLink;
  /** What the confinement did (or `{ mode: "off" }`), to be recorded in the session's log. */
  confinement: AgentProcess["confinement"];
}

/** Starts an agent for a session. The daemon's own is `launchProcess`; tests hand in an in-memory one. */
export type AgentLauncher = (o: LaunchOptions) => LaunchedAgent;

/** Overlay of capability objects, a provider's over ours. */
function mergeCaps(a: Record<string, unknown>, b?: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...a };
  for (const [k, v] of Object.entries(b ?? {})) {
    const cur = out[k];
    out[k] = cur && v && typeof cur === "object" && typeof v === "object" ? mergeCaps(cur as Record<string, unknown>, v as Record<string, unknown>) : v;
  }
  return out;
}

/** What this client can do, plus whatever the agent's provider asks for (e.g. prompt suggestions). */
export function clientCapabilities(provider: AgentProvider): acp.ClientCapabilities {
  return mergeCaps({ fs: { readTextFile: true, writeTextFile: true }, _meta: { "terminal-auth": true } }, provider.clientCapabilities) as acp.ClientCapabilities;
}

/** The real thing: the provider's process (confined if the workspace asks) spoken to over stdio. Every way to spawn an agent goes through here. */
export const launchProcess: AgentLauncher = (o) => {
  const { child, confinement } = spawnAgent({ provider: o.provider, cwd: o.cwd, mounts: o.mounts, confinement: o.confinement, dataDir: o.dataDir });
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk: string) => o.log(chunk));
  child.on("exit", (code, signal) => {
    o.exited(code, signal);
  });

  let app = acp.client({ name: "maalem" }).onNotification(acp.methods.client.session.update, ({ params }) => o.client.update(params));
  // agents that push their account quota bring their own (unstable, custom) notification
  if (o.provider.quota) {
    app = app.onNotification<{ pools?: QuotaPoolInfo[] }>(o.provider.quota.updateMethod, (raw) => (raw ?? {}) as { pools?: QuotaPoolInfo[] }, ({ params }) => {
      if (params.pools) o.client.quota(params.pools);
    });
  }
  app = app
    .onRequest(acp.methods.client.session.requestPermission, ({ params }) => o.client.permission(params))
    .onRequest(acp.methods.client.fs.readTextFile, ({ params }) => o.client.readTextFile(params))
    .onRequest(acp.methods.client.fs.writeTextFile, ({ params }) => o.client.writeTextFile(params));

  const stream = acp.ndJsonStream(
    Writable.toWeb(child.stdin) as unknown as WritableStream<Uint8Array>,
    Readable.toWeb(child.stdout) as unknown as ReadableStream<Uint8Array>,
  );
  const conn = app.connect(stream);
  const agent = conn.agent;
  const link: AgentLink = {
    initialize: (params) => agent.request(acp.methods.agent.initialize, params),
    newSession: (params) => agent.request(acp.methods.agent.session.new, params),
    resumeSession: (params) => agent.request(acp.methods.agent.session.resume, params),
    loadSession: (params) => agent.request(acp.methods.agent.session.load, params),
    setMode: (params) => agent.request(acp.methods.agent.session.setMode, params),
    setConfigOption: (params) => agent.request(acp.methods.agent.session.setConfigOption, params as never) as Promise<{ configOptions?: unknown }>,
    prompt: (params) => agent.request(acp.methods.agent.session.prompt, params) as ReturnType<AgentLink["prompt"]>,
    cancel: (sessionId) => agent.notify(acp.methods.agent.session.cancel, { sessionId }),
    quotaStatus: (method) => agent.request<{ pools?: QuotaPoolInfo[] }>(method, {}),
    close: () => {
      conn.close();
      child.kill("SIGTERM");
    },
  };
  return { link, confinement };
};
