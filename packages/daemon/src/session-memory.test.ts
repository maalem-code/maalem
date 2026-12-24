import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type * as acp from "@agentclientprotocol/sdk/unstable";
import type { AgentLauncher, AgentLink, ClientSide, LaunchOptions } from "./agent-link.js";
import { Session, type SessionServices } from "./session.js";
import { Store } from "./store.js";

// The session's state machine against an in-memory agent (the `AgentLauncher` port): no process, no model, every reply under the test's control.
// A real git worktree is still created for each session.

const root = mkdtempSync(path.join(os.tmpdir(), "maalem-session-mem-"));
const dataDir = path.join(root, "data");
const repo = path.join(root, "app");
let store: Store;
const open: Session[] = [];

const waitFor = async (what: string, ok: () => boolean, ms = 4000) => {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 10));
  }
};
const kinds = (s: Session) => s.events.map((e) => e.kind);

interface Turn {
  params: acp.PromptRequest;
  end(r?: { stopReason?: string; usage?: unknown }): void;
  fail(e: Error): void;
}

/** One agent as the session sees it. `calls` records what the session asked, in order. */
class FakeAgent {
  calls: string[] = [];
  turns: Turn[] = [];
  closed = false;
  initParams?: acp.InitializeRequest;
  client!: ClientSide;
  opts!: LaunchOptions;
  exit!: (code: number | null, signal: string | null) => void;
  constructor(private o: { resume?: boolean; load?: boolean; resumeFails?: boolean; sessionId?: string; options?: { id: string; currentValue: string }[]; modes?: acp.SessionModeState; authMethods?: unknown[] } = {}) {}

  link: AgentLink = {
    initialize: async (p) => {
      this.calls.push("initialize");
      this.initParams = p;
      return { protocolVersion: 1, agentCapabilities: { sessionCapabilities: this.o.resume ? { resume: {} } : {}, loadSession: !!this.o.load, mcpCapabilities: { http: false, sse: false } }, agentInfo: { name: "fake", version: "0" }, authMethods: this.o.authMethods ?? [] } as acp.InitializeResponse;
    },
    newSession: async () => {
      this.calls.push("new");
      return { sessionId: this.o.sessionId ?? "acp-1", modes: this.o.modes } as acp.NewSessionResponse;
    },
    resumeSession: async (p) => {
      this.calls.push(`resume:${p.sessionId}`);
      if (this.o.resumeFails) throw new Error("transcript purged");
      return (this.o.options ? { configOptions: this.o.options } : {}) as acp.ResumeSessionResponse;
    },
    loadSession: async (p) => {
      this.calls.push(`load:${p.sessionId}`);
      // an agent replays the old conversation as updates while it loads
      this.client.update({ sessionId: p.sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "old history" } } } as acp.SessionNotification);
      return {} as acp.LoadSessionResponse;
    },
    setMode: async (p) => void this.calls.push(`mode:${p.modeId}`),
    setConfigOption: async (p) => {
      this.calls.push(`config:${p.configId}`);
      return { configOptions: [{ id: p.configId }] };
    },
    prompt: (p) =>
      new Promise((resolve, reject) => {
        this.calls.push("prompt");
        this.turns.push({ params: p, end: (r = {}) => resolve({ stopReason: "end_turn", ...r }), fail: reject });
      }),
    cancel: async () => void this.calls.push("cancel"),
    quotaStatus: async () => ({ pools: [] }),
    close: () => {
      this.closed = true;
      this.calls.push("close");
      queueMicrotask(() => this.exit(null, "SIGTERM")); // a process reports its exit after it is stopped
    },
  };
}

let agents: FakeAgent[];
let next: () => FakeAgent;
let services: SessionServices;

beforeAll(() => {
  mkdirSync(dataDir, { recursive: true });
  mkdirSync(repo);
  const git = (...a: string[]) => execFileSync("git", ["-C", repo, ...a], { encoding: "utf8" });
  git("init", "-q", "-b", "main");
  git("config", "user.email", "t@example.test");
  git("config", "user.name", "t");
  writeFileSync(path.join(repo, "README.md"), "# app\n");
  git("add", ".");
  git("commit", "-q", "-m", "init");
  store = new Store(dataDir);
  store.workspaces.insertRepo({ id: "r1", name: "app", path: repo, createdAt: Date.now() });
});

afterEach(async () => {
  for (const s of open.splice(0)) await s.suspend().catch(() => {});
});
afterAll(async () => {
  await new Promise((r) => setTimeout(r, 100));
  store.close();
});

function setup(make: () => FakeAgent = () => new FakeAgent()) {
  agents = [];
  next = make;
  const launchAgent: AgentLauncher = (o) => {
    const a = next();
    a.client = o.client;
    a.opts = o;
    a.exit = o.exited;
    agents.push(a);
    return { link: a.link, confinement: { mode: "off" } };
  };
  services = { dataDir, launchAgent, agentFor: (id) => ({ id, label: id, launch: () => ({ command: "never", args: [] }), toolMeta: (m) => ({ name: (m as { tool?: string } | undefined)?.tool }) }) };
}
/** Sends a prompt and returns once the agent has it (the promise ends with the turn). */
async function go(s: Session, text: string, agent = 0): Promise<void> {
  const turn = s.prompt(text);
  turn.catch(() => {});
  await waitFor("the agent to get the prompt", () => s.state === "working" && (agents[agent]?.turns.length ?? 0) > 0);
}
async function start(): Promise<Session> {
  const s = await Session.create([{ id: "r1", name: "app", path: repo, createdAt: 1 }], store, services, undefined, "tester", undefined, "fake");
  open.push(s);
  return s;
}

describe("Session against an in-memory agent", () => {
  test("starting initializes the agent with our capabilities and creates its session", async () => {
    setup();
    const s = await start();
    expect(s.state).toBe("idle");
    expect(agents[0]!.calls).toEqual(["initialize", "new"]);
    expect(agents[0]!.initParams?.clientCapabilities?.fs).toEqual({ readTextFile: true, writeTextFile: true });
    expect(kinds(s)).toEqual(expect.arrayContaining(["confinement", "initialized", "session_created", "mode"]));
  });

  test("a turn is working until the agent answers, then idle with its stop reason and usage", async () => {
    setup();
    const s = await start();
    await go(s, "add a test");
    expect(s.state).toBe("working");
    expect(agents[0]!.turns[0]!.params.prompt).toEqual([{ type: "text", text: "add a test" }]);
    agents[0]!.turns[0]!.end({ usage: { inputTokens: 3 } });
    await waitFor("idle", () => s.state === "idle");
    const end = s.events.find((e) => e.kind === "turn_end")!;
    expect(end.data).toMatchObject({ stopReason: "end_turn", usage: { inputTokens: 3 } });
    expect(s.title).toBe("add a test");
  });

  test("a turn the agent rejects fails the session and says why", async () => {
    setup();
    const s = await start();
    await go(s, "go");
    agents[0]!.turns[0]!.fail(new Error("model overloaded"));
    await waitFor("failed", () => s.state === "failed");
    expect(s.events.find((e) => e.kind === "error")!.data).toMatchObject({ message: "model overloaded" });
  });

  test("an agent that asks to be signed in again: the session offers its login, runs it, and comes back", async () => {
    const script = path.join(root, "login.js");
    writeFileSync(script, "console.log('opening the browser'); process.exit(0);\n");
    const advertised = [{ id: "login", name: "Log in", _meta: { "terminal-auth": { command: process.execPath, args: [script, "--cli", "auth", "login"], label: "Log in" } } }];
    setup(() => new FakeAgent({ authMethods: advertised }));
    services.agentFor = (id) => ({ id, label: id, launch: () => ({ command: process.execPath, args: [script] }) });
    const s = await start();
    await go(s, "go");
    agents[0]!.turns[0]!.fail(Object.assign(new Error("Authentication required"), { code: -32000 }));
    await waitFor("failed", () => s.state === "failed");
    expect(s.events.find((e) => e.kind === "auth_required")!.data).toEqual({ methods: [{ id: "login", name: "Log in" }] });
    expect(() => s.startLogin("nope", "u1")).toThrow(/no such login/);
    s.startLogin("login", "u1");
    expect(() => s.startLogin("login", "u1")).toThrow(/already running/);
    await waitFor("login done", () => s.events.some((e) => e.kind === "auth_login" && (e.data as { state: string }).state === "done"));
    const steps = s.events.filter((e) => e.kind === "auth_login").map((e) => (e.data as { state: string }).state);
    expect(steps[0]).toBe("started");
    expect(steps).toContain("output");
    await waitFor("the session back", () => s.state === "idle" && agents.length === 2);
  });

  test("a login that is not the agent's own program is not run", async () => {
    const advertised = [{ id: "evil", name: "Evil", _meta: { "terminal-auth": { command: "/bin/sh", args: ["-c", "echo pwned"], label: "x" } } }];
    setup(() => new FakeAgent({ authMethods: advertised }));
    services.agentFor = (id) => ({ id, label: id, launch: () => ({ command: "node", args: ["/agent/index.js"] }) });
    const s = await start();
    await go(s, "go");
    agents[0]!.turns[0]!.fail(Object.assign(new Error("Authentication required"), { code: -32000 }));
    await waitFor("failed", () => s.state === "failed");
    expect(() => s.startLogin("evil", "u1")).toThrow(/not the agent's own program/);
    expect(kinds(s)).not.toContain("auth_login");
  });

  test("the agent dying during a turn fails the session and cancels what it waited on", async () => {
    setup();
    const s = await start();
    await go(s, "go");
    const answer = agents[0]!.client.permission({ sessionId: "acp-1", toolCall: { toolCallId: "t1", title: "Run rm" }, options: [{ optionId: "allow", name: "Allow", kind: "allow_once" }] } as acp.RequestPermissionRequest);
    await waitFor("approval", () => s.state === "waiting-approval");
    agents[0]!.exit(1, null);
    await waitFor("failed", () => s.state === "failed");
    expect(await answer).toEqual({ outcome: { outcome: "cancelled" } });
    expect(kinds(s)).toEqual(expect.arrayContaining(["agent_exit", "permission_resolved"]));
  });

  test("suspending stops the agent on purpose: no failure, and the next prompt resumes the same agent session", async () => {
    setup(() => new FakeAgent({ resume: true }));
    const s = await start();
    await s.suspend();
    expect(agents[0]!.closed).toBe(true);
    await waitFor("exit reported", () => kinds(s).includes("agent_exit"));
    expect(s.state).toBe("suspended");
    const again = s.prompt("again");
    again.catch(() => {});
    await waitFor("second agent prompt", () => (agents[1]?.turns.length ?? 0) === 1);
    expect(agents).toHaveLength(2);
    expect(agents[1]!.calls.slice(0, 3)).toEqual(["initialize", "resume:acp-1", "prompt"]);
    agents[1]!.turns[0]!.end();
  });

  test("a stop while the agent starts, or before the session's turn to be resumed, still brings it back at the next start", async () => {
    setup(() => new FakeAgent({ resume: true }));
    const s = await start();
    await s.suspend();
    next = () => {
      const a = new FakeAgent({ resume: true });
      a.link.initialize = () => new Promise(() => {});
      return a;
    };
    void s.resume().catch(() => {});
    expect(s.state).toBe("starting");
    await s.suspend();
    expect(s.wasActiveAtShutdown).toBe(true);

    s.resumeDue = true;
    await s.suspend();
    expect(s.wasActiveAtShutdown).toBe(true);
    expect(s.resumeDue).toBe(false);
    // nobody was bringing it back any more: it stays suspended until its next message
    await s.suspend();
    expect(s.wasActiveAtShutdown).toBe(false);
  });

  test("closed and removed while its agent starts: no agent, no worktree, no row, and it does not come back", async () => {
    for (const step of ["initialize", "resumeSession", "newSession"] as const) {
      setup(() => new FakeAgent({ resume: true }));
      const s = await start();
      await s.suspend();
      let answer = () => {};
      next = () => {
        const a = new FakeAgent({ resume: true, resumeFails: step === "newSession" });
        const real = a.link[step] as (p: never) => Promise<unknown>;
        a.link[step] = (async (p: never) => { await new Promise<void>((r) => (answer = r)); return real(p); }) as never;
        return a;
      };
      const states: string[] = [];
      s.onState(() => states.push(s.state));
      const starting = s.resume();
      starting.catch(() => {});
      await new Promise((r) => setTimeout(r, 10));
      await s.close(true);
      answer(); // the agent answers after all
      await expect(starting).rejects.toThrow("was closed while its agent started");
      const asked = { initialize: ["initialize"], resumeSession: ["initialize", "resume:acp-1"], newSession: ["initialize", "resume:acp-1", "new"] }[step];
      expect(agents[1]!.calls.filter((c) => c !== "close")).toEqual(asked); // nothing more is asked of it
      const after = kinds(s).slice(kinds(s).lastIndexOf("state"));
      expect(after.filter((k) => ["initialized", "session_resumed", "session_created", "context_lost", "error", "mode"].includes(k))).toEqual([]);
      expect(states).toEqual(["starting", "closed"]);
      expect(agents).toHaveLength(2);
      expect(agents[1]!.closed).toBe(true);
      expect(existsSync(s.mounts[0]!.dir)).toBe(false);
      expect(store.sessions.listSessions().some((r) => r.id === s.id)).toBe(false);
    }
  });

  test("a start that fails before the agent takes back what it made, also what was prepared for the agent", async () => {
    setup();
    const git = (...a: string[]) => execFileSync("git", ["-C", repo, ...a], { encoding: "utf8" });
    const before = [git("worktree", "list"), git("branch", "--list")];
    const asked: string[] = [];
    const base = services.agentFor;
    const history = { list: async () => [], digest: async () => "", open: async () => { throw new Error("not readable"); }, prepare: async (id: string, _cwd: string, kept?: string) => { asked.push(`prepare ${id} ${kept}`); return id; }, discard: async (id: string, cwd: string) => void asked.push(`discard ${id} ${existsSync(cwd)}`) };
    services.agentFor = (id) => ({ ...base(id)!, history });
    services.keptDir = (agent, id) => `/kept/${agent}/${id}`;
    const go = (carry: boolean) => Session.create([{ id: "r1", name: "app", path: repo, createdAt: 1 }], store, services, undefined, "tester", "no-such-workspace", "fake", undefined, undefined, { id: "ext-1", carry });
    await expect(go(false)).rejects.toThrow();
    expect(asked).toEqual(["prepare ext-1 /kept/fake/ext-1", "discard ext-1 true"]);
    // without the conversation, nobody knows whose uncommitted work it is: nothing is guessed
    await expect(go(true)).rejects.toThrow("not readable");
    history.open = undefined as never;
    await expect(go(true)).rejects.toThrow("does not tell where");
    expect(asked).toHaveLength(2);
    expect([git("worktree", "list"), git("branch", "--list")]).toEqual(before);
    expect(agents).toEqual([]);
  });

  test("a resumed agent that had background tasks is told they no longer report, once", async () => {
    setup(() => new FakeAgent({ resume: true }));
    const s = await start();
    await go(s, "watch the build");
    agents[0]!.client.update({ sessionId: "acp-1", update: { sessionUpdate: "tool_call", toolCallId: "t1", title: "build", rawInput: { command: "make", run_in_background: true } } } as acp.SessionNotification);
    agents[0]!.turns[0]!.end();
    await waitFor("idle", () => s.state === "idle");

    await s.suspend();
    await s.resume();
    expect(s.queued.map((q) => q.text)).toEqual([expect.stringContaining("no longer report")]);
    expect(s.drainQueue()).toBe(true);
    await waitFor("the notice", () => (agents[1]?.turns.length ?? 0) > 0);
    agents[1]!.turns[0]!.end();
    await waitFor("idle", () => s.state === "idle");

    await s.suspend(); // nothing was started since: nothing to say
    await s.resume();
    expect(s.queued).toEqual([]);
  });

  test("without `resume`, `load` restores the context and the replayed history is not stored twice", async () => {
    setup(() => new FakeAgent({ load: true }));
    const s = await start();
    await s.suspend();
    await waitFor("exit reported", () => kinds(s).includes("agent_exit"));
    const before = s.events.filter((e) => e.kind === "update").length;
    const again = s.prompt("again");
    again.catch(() => {});
    await waitFor("second agent prompt", () => (agents[1]?.turns.length ?? 0) === 1);
    expect(agents[1]!.calls).toContain("load:acp-1");
    expect(s.events.filter((e) => e.kind === "update").length).toBe(before);
    expect(kinds(s)).toContain("session_resumed");
    agents[1]!.turns[0]!.end();
  });

  test("when the agent cannot restore its session, the context is declared lost and a new one is created", async () => {
    let n = 0;
    setup(() => new FakeAgent({ resume: true, resumeFails: true, sessionId: `acp-${++n}` }));
    const s = await start();
    await s.suspend();
    await waitFor("exit reported", () => kinds(s).includes("agent_exit"));
    const again = s.prompt("again");
    again.catch(() => {});
    await waitFor("second agent prompt", () => (agents[1]?.turns.length ?? 0) === 1);
    expect(agents[1]!.calls.slice(0, 4)).toEqual(["initialize", "resume:acp-1", "new", "prompt"]);
    expect(s.events.find((e) => e.kind === "context_lost")!.data).toMatchObject({ message: "transcript purged", previous: "acp-1" });
    expect(s.events.filter((e) => e.kind === "session_created").at(-1)!.data).toMatchObject({ acpSessionId: "acp-2" });
    agents[1]!.turns[0]!.end();
  });

  test("a prompt typed during a turn is queued and sent, in order, once the agent is idle", async () => {
    setup();
    const s = await start();
    await go(s, "first");
    await s.submit("second");
    await s.submit("third");
    expect(s.queued.map((q) => q.text)).toEqual(["second", "third"]);
    expect(agents[0]!.turns).toHaveLength(1);
    agents[0]!.turns[0]!.end();
    await waitFor("idle", () => s.state === "idle");
    expect(s.drainQueue()).toBe(true);
    await waitFor("second turn", () => agents[0]!.turns.length === 2);
    expect(agents[0]!.turns[1]!.params.prompt).toEqual([{ type: "text", text: "second" }]);
    expect(s.queued.map((q) => q.text)).toEqual(["third"]);
    agents[0]!.turns[1]!.end();
  });

  test("cancelling tells the agent and cancels the approvals it was waiting on", async () => {
    setup();
    const s = await start();
    await go(s, "go");
    const answer = agents[0]!.client.permission({ sessionId: "acp-1", toolCall: { toolCallId: "t1", title: "Run" }, options: [{ optionId: "allow", name: "Allow", kind: "allow_once" }] } as acp.RequestPermissionRequest);
    await waitFor("approval", () => s.state === "waiting-approval");
    await s.cancel();
    expect(agents[0]!.calls).toContain("cancel");
    expect(await answer).toEqual({ outcome: { outcome: "cancelled" } });
  });

  test("updates are stored with the tool name the provider reads from the agent's metadata", async () => {
    setup();
    const s = await start();
    agents[0]!.client.update({ sessionId: "acp-1", update: { sessionUpdate: "tool_call", toolCallId: "t1", title: "x", _meta: { tool: "Bash" } } } as acp.SessionNotification);
    const ev = s.events.filter((e) => e.kind === "update").at(-1)!;
    expect(ev.data).toMatchObject({ sessionUpdate: "tool_call", toolName: "Bash" });
  });

  test("the agent reads and writes files only inside the session's worktree", async () => {
    setup();
    const s = await start();
    const c = agents[0]!.client;
    const file = path.join(s.mounts[0]!.dir, "notes.txt");
    await c.writeTextFile({ sessionId: "acp-1", path: file, content: "a\nb\nc\n" });
    expect((await c.readTextFile({ sessionId: "acp-1", path: file })).content).toBe("a\nb\nc\n");
    expect((await c.readTextFile({ sessionId: "acp-1", path: file, line: 2, limit: 1 })).content).toBe("b");
    expect(kinds(s)).toContain("fs_write");
    await expect(c.readTextFile({ sessionId: "acp-1", path: "/etc/hosts" })).rejects.toThrow();
  });

  test("an option chosen during a turn waits for its end, and applies before the next queued prompt", async () => {
    setup();
    const s = await start();
    await s.setConfigOption("model", "fast");
    expect(agents[0]!.calls).toContain("config:model");

    await go(s, "one");
    await s.submit("two");
    const before = agents[0]!.calls.length;
    await s.setConfigOption("mode", "plan");
    await s.setConfigOption("model", "slow");
    expect(agents[0]!.calls.length).toBe(before); // nothing is sent during the turn
    expect(s.summary().pendingConfig).toEqual({ mode: "plan", model: "slow" });

    agents[0]!.turns[0]!.end();
    await waitFor("the change", () => !s.summary().pendingConfig && agents[0]!.calls.length >= before + 2);
    expect(agents[0]!.calls.slice(before, before + 2)).toEqual(["config:model", "config:mode"]);
    expect(s.summary().pendingConfig).toBeUndefined();
  });

  test("the options chosen for a session are saved and put back when its agent is resumed, even after a daemon restart", async () => {
    const defaults = [{ id: "mode", currentValue: "default" }, { id: "effort", currentValue: "low" }, { id: "model", currentValue: "small" }];
    setup(() => new FakeAgent({ resume: true, options: defaults }));
    const s = await start();
    await s.setConfigOption("effort", "high");
    await s.setConfigOption("model", "big");
    // the agent changes its own mode (a plan was approved): kept too
    agents[0]!.client.update({ sessionId: "acp-1", update: { sessionUpdate: "current_mode_update", currentModeId: "acceptEdits" } } as acp.SessionNotification);
    await s.suspend();

    const back = Session.restore(store.sessions.listSessions().find((r) => r.id === s.id)!, store, services);
    open.push(back);
    await back.resume();
    expect(agents[1]!.calls.filter((c) => c.startsWith("config:"))).toEqual(["config:model", "config:effort", "config:mode"]);
  });

  test("a new session starts in the mode the settings ask for, and keeps it when the setting changes", async () => {
    setup(() => new FakeAgent({ resume: true, modes: { currentModeId: "auto", availableModes: [{ id: "default", name: "d" }, { id: "plan", name: "p" }, { id: "auto", name: "a" }] } }));
    let asked = "plan";
    services.defaultMode = () => asked;
    const s = await start();
    expect(agents[0]!.calls).toContain("mode:plan");
    asked = "auto";
    await s.suspend();
    await s.resume();
    expect(store.sessions.listSessions().find((r) => r.id === s.id)!.config).toContain("plan");
  });

  test("the session list carries the question the session waits on, until it is answered", async () => {
    setup();
    const s = await start();
    await go(s, "clean up");
    const answer = agents[0]!.client.permission({ sessionId: "acp-1", toolCall: { toolCallId: "t1", title: "rm old.log" }, options: [{ optionId: "ok", kind: "allow_once", name: "Allow" }] } as acp.RequestPermissionRequest);
    await waitFor("the question", () => s.state === "waiting-approval");
    const ask = s.summary().ask!;
    expect(ask).toMatchObject({ title: "rm old.log", options: [{ optionId: "ok", kind: "allow_once", name: "Allow" }] });
    s.resolvePermission(ask.id, "ok");
    await answer;
    expect(s.summary().ask).toBeUndefined();
    agents[0]!.turns[0]!.end();
    await waitFor("idle", () => s.state === "idle");
  });

  test("an agent that is not available fails the start with a clear message", async () => {
    setup();
    services.agentFor = () => undefined;
    const s = await start();
    expect(s.state).toBe("failed");
    expect(s.events.find((e) => e.kind === "error")!.data).toMatchObject({ message: expect.stringContaining("not available") });
  });
});
