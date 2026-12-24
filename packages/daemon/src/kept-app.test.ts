import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { ClientMessage, type ServerMessage, type UserInfo } from "@maalem/protocol";
import type { WebSocket } from "ws";
import type { AgentLauncher } from "./agent-link.js";
import { createApp, type App } from "./app.js";
import { handlers, type Call } from "./handlers/index.js";
import { Session } from "./session.js";

// Keeping and recovering Claude Code's sessions through the daemon's own handlers: a real store, real repositories and Claude Code's history
// reader on a made-up history; the agent is in memory and no port is opened.
const root = realpathSync(mkdtempSync(path.join(tmpdir(), "maalem-kept-app-")));
const claude = path.join(root, "claude");
const repo = path.join(root, "api");
const env = { data: process.env.MAALEM_DATA, claude: process.env.CLAUDE_CONFIG_DIR };
const git = (at: string, ...a: string[]) => execFileSync("git", ["-C", at, "-c", "user.email=t@example.test", "-c", "user.name=t", ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
let app: App;
let w = "";
let repoId = "";
let launched: string[] = [];
let silent = false; // the agent never answers
let member: Page;
let admin: Page;

const launchAgent: AgentLauncher = (o) => {
  launched.push(o.cwd);
  return {
    confinement: { mode: "off" },
    link: {
      initialize: async () => (silent ? await new Promise(() => {}) : { protocolVersion: 1, agentCapabilities: { sessionCapabilities: { resume: {} } } }) as never,
      newSession: async () => ({ sessionId: "fresh" }) as never,
      resumeSession: async () => ({}) as never,
      loadSession: async () => ({}) as never,
      setMode: async () => undefined,
      setConfigOption: async () => ({}),
      prompt: async () => ({ stopReason: "end_turn" }) as never,
      cancel: async () => undefined,
      quotaStatus: async () => ({ pools: [] }),
      close: () => o.exited(null, "SIGTERM"),
    },
  };
};

class Page {
  got: ServerMessage[] = [];
  ws = { OPEN: 1, readyState: 1, send: (s: string) => void this.got.push(JSON.parse(s) as ServerMessage), close: () => {} } as unknown as WebSocket;
  constructor(readonly user: UserInfo) {
    app.clients.add(this.ws);
    app.who.set(this.ws, user);
  }
  /** Sends a message as `main.ts` does; answers with what this page got because of it, or throws what the handler refused. */
  async ask(raw: object): Promise<ServerMessage[]> {
    const m = ClientMessage.parse(raw);
    const from = this.got.length;
    const s = "session" in m ? app.sessions.get(m.session) : undefined;
    await (handlers[m.t] as (m: unknown, c: Call) => unknown)(m, { app, ws: this.ws, me: this.user, s: s!, fail: (e) => { throw e; }, reply: (x) => app.send(this.ws, x) });
    return this.got.slice(from);
  }
}
type Of<T extends ServerMessage["t"]> = Extract<ServerMessage, { t: T }>;
const last = <T extends ServerMessage["t"]>(list: ServerMessage[], t: T) => list.filter((m) => m.t === t).at(-1) as Of<T>;

const project = (cwd: string) => path.join(claude, "projects", cwd.replace(/[^A-Za-z0-9]/g, "-"));
const line = (text: string, cwd: string, branch: string) => `${JSON.stringify({ type: "user", uuid: crypto.randomUUID(), cwd, gitBranch: branch, timestamp: "2026-12-01T10:00:00.000Z", message: { role: "user", content: text } })}\n`;
const transcript = (id: string, cwd = repo) => path.join(project(cwd), `${id}.jsonl`);
/** The one made for a Maalem session: under the id the agent resumed. */
const copyFor = (s: { id: string; cwd: string }) => transcript(app.store.sessions.listSessions().find((r) => r.id === s.id)!.acp_session_id!, s.cwd);
function outside(id: string, text: string, branch = "feat", cwd = repo) {
  mkdirSync(project(cwd), { recursive: true });
  writeFileSync(transcript(id, cwd), line(text, cwd, branch) + line("and more", cwd, branch));
}
const keep = async (...ids: string[]) => last(await admin.ask({ t: "history_keep", ref: "k", items: ids.map((id) => ({ id, workspaceId: w })) }), "history_done");
/** Everything a start could leave: worktrees, branches, rows, folders of the new session, transcripts. */
const traces = () => ({
  worktrees: git(repo, "worktree", "list"), branches: git(repo, "branch", "--list", "maalem/*"), rows: app.store.sessions.listSessions().length,
  folders: ["sessions"].flatMap((d) => (existsSync(path.join(root, "data", d)) ? readdirSync(path.join(root, "data", d)) : [])), projects: readdirSync(path.join(claude, "projects")).sort(), launched: launched.length,
});
async function boot() {
  app = await createApp({ port: 1, defaultRepo: "", launchAgent });
  admin = new Page(app.store.users.listUsers().find((u) => u.role === "admin")!);
}

beforeAll(async () => {
  process.env.MAALEM_DATA = path.join(root, "data");
  process.env.CLAUDE_CONFIG_DIR = claude;
  mkdirSync(repo);
  mkdirSync(path.join(claude, "projects"), { recursive: true });
  git(repo, "init", "-q", "-b", "main");
  writeFileSync(path.join(repo, "a.txt"), "one\n");
  writeFileSync(path.join(repo, "b.txt"), "one\n");
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "init");
  git(repo, "switch", "-qc", "feat");
  git(repo, "commit", "-q", "--allow-empty", "-m", "work on feat");
  git(repo, "switch", "-q", "main");
  await boot();
  repoId = (await app.registerRepo(repo)).id;
  w = app.workspaceFor([repoId], "work");
  app.store.users.insertUser({ id: "ana", name: "Ana", role: "member", token: "t" });
  member = new Page(app.store.users.getUser("ana")!);
});
afterAll(async () => {
  for (const s of app.sessions.values()) await s.suspend().catch(() => {});
  await app.extHost.dispose();
  app.store.close();
  for (const [k, v] of [["MAALEM_DATA", env.data], ["CLAUDE_CONFIG_DIR", env.claude]] as const) v === undefined ? delete process.env[k] : (process.env[k] = v);
  rmSync(root, { recursive: true });
});

describe("sessions kept from an agent's own history", () => {
  test("keeping several starts nothing, and makes no worktree and no row; the list says where each one belongs", async () => {
    outside("s1", "first");
    outside("s2", "second", "feat", path.join(root, "nowhere"));
    const before = traces();
    expect(await keep("s1", "missing", "s2")).toMatchObject({ ref: "k", failed: [{ id: "missing", error: expect.stringContaining("no longer exists") }] });
    expect(traces()).toEqual(before);
    const { list, busy } = last(admin.got, "kept");
    expect(busy).toBeUndefined();
    expect(list.map((s) => s.id).sort()).toEqual(["s1", "s2"]);
    expect(list.find((s) => s.id === "s1")).toMatchObject({ agent: "claude-code", title: "first", repoId, workspaceId: w, keptBy: admin.user.id, branch: "feat" });
    expect(list.find((s) => s.id === "s2")!.repoId).toBeUndefined(); // no repository: kept all the same
    expect(last(await admin.ask({ t: "history_list" }), "history").sessions.find((s) => s.id === "s1")).toMatchObject({ kept: true, repoId });
  });

  test("a member is refused everywhere, and is never told what is kept", async () => {
    for (const m of [
      { t: "history_keep", ref: "r", items: [{ id: "s1" }] }, { t: "history_unkeep", ids: ["s1"] }, { t: "history_restore", ref: "r", id: "s1" }, { t: "history_list" }, { t: "history_open", ref: "r", id: "s1" },
      { t: "create", ref: "r", workspaceId: w, adopt: "s1" }, { t: "create", ref: "r", workspaceId: w, adopt: "s1", carry: true },
    ]) await expect(member.ask(m)).rejects.toThrow("only an admin");
    await member.ask({ t: "hello", workspaceId: w, cursors: {} });
    await keep("s1");
    expect(member.got.map((m) => m.t)).not.toContain("kept");
    expect((await admin.ask({ t: "hello", workspaceId: w, cursors: {} })).map((m) => m.t)).toContain("kept");
    // an admin who no longer is one: the page that stayed open hears nothing more either
    const page = new Page({ ...member.user, role: "admin" });
    app.pushKept();
    expect(page.got).toEqual([]);
    app.clients.delete(page.ws);
  });

  test("the message itself refuses ids that are not plain", () => {
    for (const id of ["..", "../x", "a/b", ""]) {
      expect(ClientMessage.safeParse({ t: "history_keep", ref: "r", items: [{ id }] }).success).toBe(false);
      expect(ClientMessage.safeParse({ t: "history_unkeep", ids: [id] }).success).toBe(false);
      expect(ClientMessage.safeParse({ t: "create", adopt: id }).success).toBe(false);
    }
  });

  test("deleted by the agent: still listed, read, passed on, and gone on with from the branch it was on", async () => {
    rmSync(transcript("s1"));
    const listed = last(await admin.ask({ t: "history_list" }), "history").sessions.find((s) => s.id === "s1")!;
    expect(listed).toMatchObject({ gone: true, kept: true, repoId });
    expect(last(await admin.ask({ t: "history_list", recentMs: 1 }), "history").sessions).toEqual([]);
    expect(last(await admin.ask({ t: "history_open", ref: "o", id: "s1" }), "history_open").view!.events).toHaveLength(2);
    expect(last(await admin.ask({ t: "folder_changes", ref: "f", workspaceId: w, external: "s1" }), "folder_changes").folders.map((f) => f.dir)).toEqual([repo]);

    const id = last(await admin.ask({ t: "create", ref: "c", workspaceId: w, adopt: "s1" }), "created").session!;
    const s = app.sessions.get(id)!;
    expect(s.state).toBe("idle");
    expect(s.events.map((e) => e.kind)).not.toContain("context_lost");
    expect(s.events.find((e) => e.kind === "adopted")!.data).toEqual({ agent: "claude-code", externalId: "s1", by: admin.user.id, reviewFrom: { api: git(repo, "rev-parse", "main").trim() } });
    expect(s.mounts[0]!.base).toBe(git(repo, "rev-parse", "feat").trim());
    expect(readFileSync(copyFor(s), "utf8")).toContain("and more");
    expect(last(admin.got, "kept").list.find((k) => k.id === "s1")!.maalemSession).toBe(id);

    // the copy made for that session is not the original come back, and it is not what is shown of the kept one
    appendFileSync(copyFor(s), line("said in Maalem", s.cwd, "maalem/x"));
    const now = last(await admin.ask({ t: "history_list" }), "history").sessions.filter((x) => x.id === "s1" || x.copyOf === "s1");
    expect(now).toEqual([expect.objectContaining({ gone: true, kept: true, maalemSession: id, repoId, branch: "feat", updatedAt: listed.updatedAt })]);
    expect(last(await admin.ask({ t: "history_open", ref: "o", id: "s1" }), "history_open").view!.events).toHaveLength(2);

    await admin.ask({ t: "link_add", workspaceId: w, from: { kind: "maalem", id }, to: { kind: "external", agent: "claude-code", id: "s1" }, kind: "continues" });
    await admin.ask({ t: "link_context", id: app.store.governance.listLinks()[0]!.id, session: id });
    expect(JSON.stringify(s.events.filter((e) => e.kind === "user_prompt").at(-1)!.data)).toContain("First request: first");

    await admin.ask({ t: "close", session: id });
    expect(last(admin.got, "kept").list.find((k) => k.id === "s1")!.maalemSession).toBeUndefined(); // closed: free to be gone on with again
  });

  test("put back in Claude Code, with the command that goes on with it", async () => {
    const done = last(await admin.ask({ t: "history_restore", ref: "r", id: "s1" }), "history_done");
    expect(done).toMatchObject({ failed: [], command: expect.stringContaining(`cd '${repo}' && `) });
    expect(readFileSync(transcript("s1"), "utf8")).toContain("and more");
    expect(last(await admin.ask({ t: "history_restore", ref: "r", id: "never" }), "history_done").failed).toEqual([{ id: "never", error: "this session is not kept" }]);
  });

  test("going on with the uncommitted work: at the checkout's commit, which is only read", async () => {
    outside("s3", "with work");
    writeFileSync(path.join(repo, "a.txt"), "changed\n");
    rmSync(path.join(repo, "b.txt"));
    writeFileSync(path.join(repo, "new.txt"), "new\n");
    mkdirSync(path.join(repo, "nested"));
    git(path.join(repo, "nested"), "init", "-q");
    writeFileSync(path.join(repo, "nested/x"), "x");
    const status = git(repo, "status", "--porcelain");
    const id = last(await admin.ask({ t: "create", ref: "c", workspaceId: w, adopt: "s3", carry: true }), "created").session!;
    const s = app.sessions.get(id)!;
    expect(s.mounts[0]!.base).toBe(git(repo, "rev-parse", "main").trim());
    expect([readFileSync(path.join(s.cwd, "a.txt"), "utf8"), existsSync(path.join(s.cwd, "b.txt")), readFileSync(path.join(s.cwd, "new.txt"), "utf8"), existsSync(path.join(s.cwd, "nested"))]).toEqual(["changed\n", false, "new\n", false]);
    expect(s.events.find((e) => e.kind === "adopted")!.data).toMatchObject({ carried: 3 });
    expect(s.events.find((e) => e.kind === "error")!.data).toEqual({ message: expect.stringContaining("nested") });
    expect(git(repo, "status", "--porcelain")).toBe(status);
    rmSync(path.join(repo, "nested"), { recursive: true });
  });

  test("asked for uncommitted work when there is none to take: the log says so, and nobody else's is taken", async () => {
    outside("s4", "worked elsewhere", "feat", path.join(root, "removed"));
    const id = last(await admin.ask({ t: "create", ref: "c", workspaceId: w, adopt: "s4", carry: true }), "created").session!;
    const s = app.sessions.get(id)!;
    expect(s.mounts[0]!.base).toBe(git(repo, "rev-parse", "feat").trim());
    expect([git(s.cwd, "status", "--porcelain"), s.events.find((e) => e.kind === "adopted")!.data]).toEqual(["", expect.objectContaining({ carried: 0 })]);
    expect(s.events.find((e) => e.kind === "error")!.data).toEqual({ message: expect.stringContaining("the folder it worked in is gone") });
    await admin.ask({ t: "close", session: id, remove: true });
  });

  test("a checkout that moves to another commit while its work is copied, or work that would fill the disk, is refused and leaves nothing", async () => {
    let before = traces();
    app.sessionServices.freeBytes = async () => 1024 ** 3;
    await expect(admin.ask({ t: "create", workspaceId: w, adopt: "s3", carry: true })).rejects.toThrow("not enough room");
    delete app.sessionServices.freeBytes;
    expect(traces()).toEqual(before);
    // git runs this once the new worktree is made: somebody commits in the checkout before its files are copied
    const hook = path.join(repo, ".git/hooks/post-checkout");
    mkdirSync(path.dirname(hook), { recursive: true });
    writeFileSync(hook, `#!/bin/sh\nunset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE\ngit -C '${repo}' -c user.email=t@example.test -c user.name=t commit -q --allow-empty -m moved\n`, { mode: 0o755 });
    await expect(admin.ask({ t: "create", workspaceId: w, adopt: "s3", carry: true })).rejects.toThrow("moved to another commit");
    rmSync(hook);
    git(repo, "reset", "-q", "--soft", "HEAD~1");
    expect(traces()).toEqual(before);
  });

  test("the uncommitted work of a checkout in the middle of a merge or a rebase is refused before anything is created", async () => {
    const before = traces();
    for (const f of ["MERGE_HEAD", "rebase-merge"]) {
      const file = path.join(repo, ".git", f);
      f === "MERGE_HEAD" ? writeFileSync(file, "") : mkdirSync(file);
      const from = admin.got.length;
      await expect(admin.ask({ t: "create", ref: "c", workspaceId: w, adopt: "s3", carry: true })).rejects.toThrow("is unfinished");
      expect(admin.got.slice(from).find((m) => m.t === "created")).toEqual({ t: "created", ref: "c" });
      expect(traces()).toEqual(before);
      rmSync(file, { recursive: true });
    }
    await expect(admin.ask({ t: "create", workspaceId: w, carry: true })).rejects.toThrow("only a session that is adopted");
  });

  test("a start that fails leaves no worktree, no branch, no folder and no transcript", async () => {
    const before = traces();
    await expect(admin.ask({ t: "create", workspaceId: w, adopt: "unknown" })).rejects.toThrow("no longer exists");
    expect(traces()).toEqual(before);
    // refused by the database, once everything is prepared
    const second = path.join(root, "web");
    git(root, "clone", "-q", repo, second);
    const repos = [...app.store.workspaces.listRepos(), await app.registerRepo(second)];
    await expect(Session.create(repos, app.store, app.sessionServices, undefined, "x", "no-such-workspace", "claude-code", undefined, undefined, { id: "s3", carry: true })).rejects.toThrow();
    expect(traces()).toEqual(before);
    expect(git(second, "branch", "--list", "maalem/*")).toBe("");
    expect(existsSync(transcript("s3"))).toBe(true);
  });

  test("the copy made for a session over several repositories is not taken for the original either", async () => {
    outside("s5", "over two");
    const repos = app.store.workspaces.listRepos();
    const s = await Session.create(repos, app.store, app.sessionServices, undefined, admin.user.id, w, "claude-code", undefined, undefined, { id: "s5" });
    app.track(s);
    expect(s.mounts).toHaveLength(2);
    expect(existsSync(copyFor(s))).toBe(true);
    const left = async () => last(await admin.ask({ t: "history_list" }), "history").sessions.filter((x) => x.id === "s5" || x.copyOf === "s5");
    expect(await left()).toMatchObject([{ id: "s5", maalemSession: s.id }]);
    rmSync(transcript("s5"));
    expect(await left()).toEqual([]); // it goes on in Maalem
    await s.close(true);
    app.sessions.delete(s.id);
    expect(await left()).toMatchObject([{ gone: true, copyOf: "s5" }]); // what is left of it can still be brought back
  });

  test("a restart keeps the list, and takes what was added meanwhile, even when an agent that comes back never answers", async () => {
    const list = app.kept.list().map((s) => s.id).sort();
    appendFileSync(transcript("s1"), line("said while the daemon was off", repo, "feat"));
    for (const s of app.sessions.values()) await s.suspend();
    await app.extHost.dispose();
    app.store.close();
    launched = [];
    silent = true;
    await boot();
    expect(launched).toHaveLength(1); // the first of those that come back, for ever
    expect([...app.sessions.values()].filter((s) => s.state === "starting")).toHaveLength(1);
    expect(app.kept.list().map((s) => s.id).sort()).toEqual(list);
    const end = Date.now() + 5000;
    const copy = path.join(app.kept.dirOf("claude-code", "s1")!, "transcript.jsonl");
    while (!readFileSync(copy, "utf8").includes("while the daemon was off") && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
    expect(readFileSync(copy, "utf8")).toContain("while the daemon was off");
    await admin.ask({ t: "history_unkeep", ids: ["s1"] });
    expect(last(admin.got, "kept").list.map((s) => s.id)).toEqual(["s2"]);
    expect(existsSync(transcript("s1"))).toBe(true);
  });
});
