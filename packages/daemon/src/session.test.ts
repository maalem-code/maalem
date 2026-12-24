import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ApprovalRule } from "@maalem/protocol";
import { repairRow, Session, type SessionServices } from "./session.js";
import { Store } from "./store.js";

// Sessions run against the scripted ACP agent (fixtures/scripted-agent.ts): a real process, a real git worktree, no model.
const root = mkdtempSync(path.join(os.tmpdir(), "maalem-session-"));
const dataDir = path.join(root, "data");
const repo = path.join(root, "app");
const fixture = path.resolve(import.meta.dir, "../fixtures/scripted-agent.ts");
let store: Store;
const open: Session[] = [];

const waitFor = async (what: string, ok: () => boolean, ms = 8000) => {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 20));
  }
};
const kinds = (s: Session) => s.events.map((e) => e.kind);
const repos = () => [{ id: "r1", name: "app", path: repo, createdAt: 1 }];
/** What the daemon would hand every session; tests flip the fields they care about. */
let services: SessionServices;

async function start(): Promise<Session> {
  const s = await Session.create(repos(), store, services, undefined, "tester", undefined, "scripted");
  open.push(s);
  return s;
}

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
  services = { dataDir, agentFor: (id) => (id === "scripted" ? { id, label: "Scripted", launch: () => ({ command: "bun", args: [fixture] }) } : undefined) };
});

afterEach(async () => {
  delete services.budgetBlock;
  delete services.rulesFor;
  delete services.isOwnTool;
  for (const s of open.splice(0)) await s.suspend().catch(() => {});
});

afterAll(async () => {
  await new Promise((r) => setTimeout(r, 400)); // the agents just stopped: let their exit events land before the database closes
  store.close();
});

describe("Session lifecycle", () => {
  test("a new session creates its worktree, starts the agent and ends idle", async () => {
    const s = await start();
    expect(s.state).toBe("idle");
    expect(existsSync(s.mounts[0]!.dir)).toBe(true);
    expect(kinds(s)).toEqual(expect.arrayContaining(["worktree", "confinement", "initialized", "session_created", "mode"]));
    expect(s.events.map((e) => e.seq)).toEqual(s.events.map((_, i) => i + 1));
  });

  test("a prompt runs a turn: working, then idle, with the title taken from the prompt", async () => {
    const s = await start();
    const states: string[] = [];
    s.onState(() => states.push(s.state));
    await s.prompt("hello there", undefined, "ana");
    expect(states).toEqual(["working", "idle"]);
    expect(s.title).toBe("hello there");
    const prompt = s.events.find((e) => e.kind === "user_prompt")!;
    expect(prompt.data).toEqual({ text: "hello there", by: "ana" });
    expect(kinds(s)).toContain("turn_end");
    expect(JSON.stringify(s.events.filter((e) => e.kind === "update"))).toContain("echo: hello there");
  });

  test("two prompts started in the same tick: only one turn starts", async () => {
    const s = await start();
    const results = await Promise.allSettled([s.prompt("one"), s.prompt("two")]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(s.events.filter((e) => e.kind === "user_prompt")).toHaveLength(1);
  });

  test("a prompt typed during a turn is queued, then sent in order once the agent is idle", async () => {
    const s = await start();
    s.onState(() => {
      if (s.state === "idle") s.drainQueue(); // what the app does on every idle
    });
    const first = s.prompt("slow 300 first");
    await waitFor("working", () => s.state === "working");
    await s.submit("second");
    expect(s.queued).toHaveLength(1);
    await first;
    await waitFor("queue drained", () => s.queued.length === 0 && s.state === "idle" && s.events.filter((e) => e.kind === "turn_end").length === 2);
    const asked = s.events.filter((e) => e.kind === "user_prompt").map((e) => (e.data as { text: string }).text);
    expect(asked).toEqual(["slow 300 first", "second"]);
    expect(kinds(s)).toEqual(expect.arrayContaining(["prompt_queued", "prompt_dequeued"]));
  });

  test("a budget block refuses the prompt before anything is recorded", async () => {
    const s = await start();
    services.budgetBlock = () => "budget used up";
    await expect(s.prompt("hi")).rejects.toThrow("budget used up");
    expect(kinds(s)).not.toContain("user_prompt");
    expect(s.state).toBe("idle");
  });

  test("suspend stops the agent; the next prompt wakes it and the session carries on", async () => {
    const s = await start();
    await s.suspend();
    expect(s.state).toBe("suspended");
    expect(s.events.filter((e) => e.kind === "suspended").at(-1)!.data).toMatchObject({ active: true });
    await s.prompt("back again");
    expect(s.state).toBe("idle");
    // the scripted agent cannot resume a session: the context is reported lost, not hidden
    expect(kinds(s)).toContain("context_lost");
  });

  test("close(true) removes the worktree and the session's rows", async () => {
    const s = await start();
    const dir = s.mounts[0]!.dir;
    await s.close(true);
    expect(existsSync(dir)).toBe(false);
    expect(store.sessions.listSessions().some((r) => r.id === s.id)).toBe(false);
  });

  test("an adopted session shows the work its branch already holds, and what was said before", async () => {
    const work = path.join(root, "adopted");
    const git = (...a: string[]) => execFileSync("git", ["-C", work, "-c", "user.email=t@example.test", "-c", "user.name=t", ...a], { encoding: "utf8" });
    execFileSync("git", ["clone", "-q", repo, work]);
    git("switch", "-qc", "feat");
    writeFileSync(path.join(work, "feature.txt"), "done before the import\n");
    git("add", ".");
    git("commit", "-qm", "work");
    store.workspaces.insertRepo({ id: "r3", name: "adopted", path: work, createdAt: Date.now() });
    const scripted = services.agentFor;
    const past = { places: [work], updatedAt: 1, events: [{ seq: 1, ts: 1, kind: "user_prompt", data: { text: "before" } }], cursor: "x:1", reset: true, earlier: 0, title: "Past work" };
    services.agentFor = (id) => ({ ...scripted(id)!, history: { list: async () => [], digest: async () => "", prepare: async (x) => x, open: async () => past } });
    try {
      const s = await Session.create([{ id: "r3", name: "adopted", path: work, createdAt: 1 }], store, services, undefined, "tester", undefined, "scripted", undefined, undefined, { id: "ext-1" });
      open.push(s);
      expect((await s.diff())[0]!.diff).toContain("+done before the import");
      expect(s.title).toBe("Past work");
      expect(s.events.find((e) => e.kind === "imported")!.data).toMatchObject({ entries: past.events });
      expect(s.mounts[0]!.base).toBe(git("rev-parse", "HEAD").trim()); // nothing new to deliver yet
      const again = Session.restore(store.sessions.listSessions().find((r) => r.id === s.id)!, store, services);
      expect((await again.diff())[0]!.diff).toContain("+done before the import");
    } finally {
      services.agentFor = scripted;
    }
  });
  test("a removal that failed half way can be asked again", async () => {
    const other = path.join(root, "second");
    execFileSync("git", ["clone", "-q", repo, other]);
    store.workspaces.insertRepo({ id: "r2", name: "second", path: other, createdAt: Date.now() });
    const s = await Session.create([...repos(), { id: "r2", name: "second", path: other, createdAt: 1 }], store, services, undefined, "tester", undefined, "scripted");
    open.push(s);
    const [first, second] = s.mounts.map((m) => m.dir) as [string, string];
    execFileSync("git", ["-C", other, "worktree", "lock", second]);
    await expect(s.close(true)).rejects.toThrow();
    expect([existsSync(first), existsSync(second)]).toEqual([false, true]);
    execFileSync("git", ["-C", other, "worktree", "unlock", second]);
    await s.close(true);
    expect(existsSync(second)).toBe(false);
    expect(execFileSync("git", ["-C", other, "branch", "--list", "maalem/*"], { encoding: "utf8" })).toBe("");
    expect(store.sessions.listSessions().some((r) => r.id === s.id)).toBe(false);
  });
});

describe("Session permissions", () => {
  const ask = async (s: Session) => {
    const turn = s.prompt("write notes.txt hello");
    await waitFor("approval", () => s.state === "waiting-approval");
    return { turn, id: (s.events.find((e) => e.kind === "permission")!.data as { id: string }).id };
  };

  test("without rules the human decides; allowing writes the file inside the worktree", async () => {
    const s = await start();
    const { turn, id } = await ask(s);
    expect(s.summary().pendingApprovals).toBe(1);
    expect(s.resolvePermission(id, "allow", "ana")).toBe(true);
    expect(s.resolvePermission(id, "allow", "ana")).toBe(false); // answered once
    await turn;
    expect(readFileSync(path.join(s.mounts[0]!.dir, "notes.txt"), "utf8")).toBe("hello\n");
    expect(s.events.find((e) => e.kind === "permission_resolved")!.data).toMatchObject({ id, optionId: "allow", by: "ana" });
    expect(s.state).toBe("idle");
  });

  test("denying leaves the file unwritten", async () => {
    const s = await start();
    const { turn, id } = await ask(s);
    s.resolvePermission(id, "deny", "ana");
    await turn;
    expect(existsSync(path.join(s.mounts[0]!.dir, "notes.txt"))).toBe(false);
  });

  test("a workspace rule answers in the human's place and says which rule did", async () => {
    const s = await start();
    const rule: ApprovalRule = { id: "rule1", workspaceId: "w", tool: "edit", scope: "worktree", action: "allow", createdAt: 1 };
    services.rulesFor = () => [rule];
    await s.prompt("write auto.txt yes");
    expect(kinds(s)).not.toContain("permission");
    expect(s.events.find((e) => e.kind === "auto_approved")!.data).toMatchObject({ rule: { id: "rule1" } });
    expect(existsSync(path.join(s.mounts[0]!.dir, "auto.txt"))).toBe(true);
  });

  test("the agent's own coordination tools are approved without asking", async () => {
    const s = await start();
    services.isOwnTool = () => true;
    await s.prompt("write own.txt ok");
    expect(kinds(s)).toContain("auto_approved");
    expect(kinds(s)).not.toContain("permission");
  });

  test("suspending answers open approvals with a cancellation", async () => {
    const s = await start();
    const { id } = await ask(s);
    await s.suspend();
    expect(s.events.some((e) => e.kind === "permission_resolved" && (e.data as { id: string; optionId: unknown }).id === id && (e.data as { optionId: unknown }).optionId === null)).toBe(true);
    expect(s.summary().pendingApprovals).toBe(0);
  });
});

describe("Session recovery", () => {
  test("restore brings a session back suspended, closes dangling approvals and interrupted turns", async () => {
    const s = await start();
    void s.prompt("write r.txt x").catch(() => {});
    await waitFor("approval", () => s.state === "waiting-approval");
    // the daemon dies here: another process would read the same database
    const row = store.sessions.listSessions().find((r) => r.id === s.id)!;
    const back = Session.restore(row, store, services);
    expect(back.state).toBe("suspended");
    expect(kinds(back)).toEqual(expect.arrayContaining(["permission_resolved", "interrupted"]));
    expect(back.events.find((e) => e.kind === "permission_resolved" && (e.data as { reason?: string }).reason === "daemon restarted")).toBeTruthy();
    expect(back.queued).toEqual([]);
    expect(back.mounts[0]!.dir).toBe(s.mounts[0]!.dir);
    // two objects for one row only exist in this test: stop the old one without letting it write over the restored log
    (s as unknown as { deleted: boolean }).deleted = true;
  });

  test("a failed event write is reported once and does not stop the session", async () => {
    const s = await start();
    const real = store.events.insertEvent.bind(store);
    let failures = 0;
    store.events.insertEvent = ((id: string, e: never) => {
      if (failures < 3) {
        failures++;
        throw new Error("disk full");
      }
      return real(id, e);
    }) as typeof store.events.insertEvent;
    try {
      await s.prompt("still working");
    } finally {
      store.events.insertEvent = real;
    }
    expect(s.events.filter((e) => e.kind === "error" && String((e.data as { message: string }).message).includes("event log could not be written"))).toHaveLength(1);
  });
});

describe("Session row and log agree", () => {
  const rowOf = (s: Session) => store.sessions.listSessions().find((r) => r.id === s.id)!;

  test("title, mode, agent session id and state are on the row and in the log from the same events", async () => {
    const s = await start();
    await s.prompt("name me");
    const row = rowOf(s);
    expect(row.title).toBe("name me");
    expect(row.state).toBe("idle");
    expect(row.acp_session_id).toBeTruthy();
    const titled = s.events.find((e) => e.kind === "titled")!;
    expect(titled.data).toEqual({ title: "name me", source: "prompt" });
    s.rename("Better name", "ana");
    expect(rowOf(s).title).toBe("Better name");
    expect(s.events.at(-1)).toMatchObject({ kind: "renamed", data: { from: "name me", to: "Better name", by: "ana" } });
  });

  test("when the event cannot be written the row is not changed either", async () => {
    const s = await start();
    await s.prompt("keep me");
    const real = store.events.insertEvent.bind(store.events);
    store.events.insertEvent = (() => {
      throw new Error("disk full");
    }) as typeof store.events.insertEvent;
    try {
      s.rename("lost", "ana");
    } finally {
      store.events.insertEvent = real;
    }
    expect(rowOf(s).title).toBe("keep me"); // the row never claims what the log does not have
  });

  test("restore repairs a row that disagrees with the log, and says so", async () => {
    const s = await start();
    await s.prompt("from the log");
    s.rename("renamed in the log", "ana");
    store.sessions.updateSession(s.id, { title: "stale" }); // a crash between the two writes, or old data
    (s as unknown as { deleted: boolean }).deleted = true;
    const back = Session.restore(rowOf(s), store, services);
    expect(back.title).toBe("renamed in the log");
    expect(rowOf(s).title).toBe("renamed in the log");
  });
});

describe("repairRow", () => {
  const row = { id: "s", title: "t", state: "idle", mode: "default", acp_session_id: "a" } as never;
  const ev = (seq: number, kind: string, data: unknown) => ({ seq, ts: seq, kind, data });
  const spy = () => {
    const calls: unknown[] = [];
    return { calls, store: { sessions: { updateSession: (_id: string, p: unknown) => calls.push(p) } } as never };
  };

  test("a row that agrees is left alone, nothing is written", () => {
    const { calls, store: st } = spy();
    expect(repairRow(row, [ev(1, "titled", { title: "t", source: "prompt" }), ev(2, "mode", { mode: "default" })], st)).toBe(row);
    expect(calls).toEqual([]);
  });
  test("what the log says wins; what it does not say is kept", () => {
    const { calls, store: st } = spy();
    const fixed = repairRow(row, [ev(1, "renamed", { from: "t", to: "new", by: "u" })], st);
    expect(fixed).toMatchObject({ title: "new", mode: "default", acp_session_id: "a" });
    expect(calls).toEqual([{ title: "new" }]);
  });
  test("a session closed in the log is closed on the row", () => {
    const { calls, store: st } = spy();
    expect(repairRow(row, [ev(1, "state", { state: "closed" })], st)).toMatchObject({ state: "closed" });
    expect(calls).toEqual([{ state: "closed" }]);
  });
  test("a log with no facts changes nothing (data from before)", () => {
    const { calls, store: st } = spy();
    expect(repairRow(row, [ev(1, "user_prompt", { text: "x" })], st)).toBe(row);
    expect(calls).toEqual([]);
  });
});
