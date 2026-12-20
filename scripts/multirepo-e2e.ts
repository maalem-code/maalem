// Repositories, tasks and sessions over several repositories (real agent, real git).
// usage: bun scripts/multirepo-e2e.ts
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import WebSocket from "ws";

const PORT = 4397;
const root = mkdtempSync(path.join(os.tmpdir(), "maalem-multi-"));
const dataDir = path.join(root, "data");
const t0 = Date.now();
const log = (...a: unknown[]) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...a);
let failures = 0;
const check = (ok: boolean, what: string, extra = "") => {
  if (!ok) failures++;
  log(ok ? "PASS" : "FAIL", what, extra);
};
const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8" });
function makeRepo(name: string): string {
  const dir = path.join(root, name);
  execFileSync("mkdir", ["-p", dir]);
  git(dir, "init", "-q");
  writeFileSync(path.join(dir, "README.md"), `# ${name}\n`);
  git(dir, "add", ".");
  git(dir, "commit", "-q", "-m", "init");
  return execFileSync("git", ["rev-parse", "--show-toplevel"], { cwd: dir, encoding: "utf8" }).trim();
}
const back = makeRepo("back");
const front = makeRepo("front");
const notGit = path.join(root, "plain");
execFileSync("mkdir", ["-p", notGit]);

function startDaemon(): Promise<ChildProcess> {
  const child = spawn("bun", ["packages/daemon/src/main.ts"], {
    env: { ...process.env, PORT: String(PORT), MAALEM_DATA: dataDir },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stderr!.on("data", (d) => process.stderr.write(`  [daemon] ${d}`));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("daemon did not start")), 20_000);
    child.stdout!.on("data", (d) => {
      if (String(d).includes("maalem daemon")) {
        clearTimeout(timer);
        resolve(child);
      }
    });
  });
}
const exited = (c: ChildProcess) => new Promise<void>((r) => (c.exitCode !== null ? r() : c.once("exit", () => r())));

class Client {
  events: Record<string, { seq: number; kind: string; data: any }[]> = {};
  sessions: any[] = [];
  repos: any[] = [];
  tasks: any[] = [];
  files: Record<string, string[]> = {};
  changedFiles: Record<string, Record<string, string>> = {};
  contents: Record<string, string> = {};
  diffs: Record<string, { mount: string; diff: string }[]> = {};
  errors: string[] = [];
  ws: WebSocket;
  constructor() {
    this.ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`, { headers: { authorization: `Bearer ${readFileSync(path.join(dataDir, "owner.token"), "utf8").trim()}` } });
    this.ws.on("message", (raw) => {
      const m = JSON.parse(String(raw));
      if (m.t === "sessions") this.sessions = m.list;
      else if (m.t === "repos") this.repos = m.list;
      else if (m.t === "tasks") this.tasks = m.list;
      else if (m.t === "files") ((this.files[m.session] = m.files), (this.changedFiles[m.session] = m.changed ?? {}));
      else if (m.t === "file") this.contents[`${m.session}\0${m.path}`] = m.content;
      else if (m.t === "diff") this.diffs[m.session] = m.parts;
      else if (m.t === "error") this.errors.push(m.message);
      else if (m.t === "event") {
        (this.events[m.session] ??= []).push(m.ev);
        if (m.ev.kind === "permission") {
          const o = m.ev.data.options.find((x: any) => x.kind === "allow_once") ?? m.ev.data.options[0];
          this.send({ t: "permission", session: m.session, id: m.ev.data.id, optionId: o.optionId });
        }
      }
    });
  }
  ready() {
    return new Promise<void>((r) => this.ws.once("open", () => r()));
  }
  send(o: unknown) {
    this.ws.send(JSON.stringify(o));
  }
  async waitFor(what: string, pred: () => boolean, ms = 120_000) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (pred()) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`timeout waiting for: ${what}`);
  }
  async expectError(what: string, action: () => void, needle: string) {
    this.errors.length = 0;
    action();
    await this.waitFor(what, () => this.errors.length > 0, 15_000);
    check(this.errors[0]!.includes(needle), what, `(${this.errors[0]})`);
  }
  turnEnds = (sid: string) => (this.events[sid] ?? []).filter((e) => e.kind === "turn_end").length;
}
async function connect(): Promise<Client> {
  const c = new Client();
  await c.ready();
  c.send({ t: "hello", cursors: {} });
  return c;
}

let daemon = await startDaemon();
try {
  let a = await connect();

  // ---- 1. repository registry
  a.send({ t: "repo_add", path: back });
  a.send({ t: "repo_add", path: path.join(back, ".") }); // same repo, other spelling
  a.send({ t: "repo_add", path: front });
  await a.waitFor("2 repos", () => a.repos.length === 2);
  await new Promise((r) => setTimeout(r, 300));
  check(a.repos.length === 2 && a.repos.map((r) => r.name).sort().join() === "back,front", "repos registered once, named after their folder");
  await a.expectError("a non-git folder is refused", () => a.send({ t: "repo_add", path: notGit }), "not a git repository");
  const backId = a.repos.find((r) => r.name === "back").id as string;
  const frontId = a.repos.find((r) => r.name === "front").id as string;

  // ---- 2. a task spanning both repos
  a.send({ t: "task_create", title: "Greeting feature", description: "API + UI", repoIds: [backId, frontId] });
  await a.waitFor("task", () => a.tasks.length === 1);
  const taskId = a.tasks[0].id as string;
  check(a.tasks[0].repoIds.length === 2 && a.tasks[0].status === "open", "task created with a two-repo scope");
  await a.expectError("unknown repo in task scope refused", () => a.send({ t: "task_create", title: "x", repoIds: ["nope"] }), "unknown repository");

  // ---- 3. one session, two repositories
  a.send({
    t: "create",
    taskId,
    repoIds: [backId, frontId],
    prompt: "In back/ create greet.txt containing exactly: api. In front/ create greet.txt containing exactly: ui. Do nothing else.",
  });
  await a.waitFor("session A", () => a.sessions.length === 1);
  const A = a.sessions[0].id as string;
  await a.waitFor("turn A", () => a.turnEnds(A) >= 1);
  const sumA = a.sessions.find((s) => s.id === A);
  check(sumA.mounts.length === 2 && sumA.taskId === taskId, "session has two mounts and belongs to the task");
  check(sumA.cwd === path.join(dataDir, "sessions", A), "agent runs in a folder holding one worktree per repo", sumA.cwd);
  check(sumA.mounts.every((m: any) => m.branch === `maalem/${A}` && existsSync(m.worktree)), "one branch + worktree per repo");

  a.send({ t: "diff", session: A });
  await a.waitFor("diff parts", () => (a.diffs[A] ?? []).length === 2 && a.diffs[A]!.every((p) => p.diff.includes("greet.txt")));
  check(true, "diff is reported per repository, each containing greet.txt");
  a.send({ t: "files", session: A });
  await a.waitFor("files", () => !!a.files[A]);
  check(a.changedFiles[A]!["back/greet.txt"] === "A" && a.changedFiles[A]!["front/greet.txt"] === "A" && !("back/README.md" in a.changedFiles[A]!), "files the agent created are reported as added, untouched ones are not", JSON.stringify(a.changedFiles[A]));
  check(a.files[A]!.includes("back/greet.txt") && a.files[A]!.includes("front/greet.txt"), "file list is qualified with the repo name", a.files[A]!.join(","));
  a.send({ t: "file", session: A, path: "front/greet.txt" });
  await a.waitFor("file", () => `${A}\0front/greet.txt` in a.contents);
  check(a.contents[`${A}\0front/greet.txt`]!.trim() === "ui", "qualified path reads the right repo's file");
  await a.expectError("path escaping the mount is refused", () => a.send({ t: "file", session: A, path: "back/../../../../../etc/hosts" }), "outside worktree");
  await a.expectError("unknown repo prefix is refused", () => a.send({ t: "file", session: A, path: "nope/greet.txt" }), "unknown repository");
  await a.expectError("unqualified path is refused in a multi-repo session", () => a.send({ t: "file", session: A, path: "greet.txt" }), "unknown repository");
  check(git(back, "status", "--porcelain").trim() === "" && git(front, "status", "--porcelain").trim() === "", "source repositories are untouched");

  // ---- 4. repo in use cannot be removed
  await a.expectError("a mounted repo cannot be removed", () => a.send({ t: "repo_remove", id: backId }), "used by a session");

  // ---- 5. second session on the same task, one repo only: agent runs inside the worktree
  a.send({ t: "create", taskId, repoIds: [backId], prompt: "Reply with the single word: ok" });
  await a.waitFor("session B", () => a.sessions.length === 2);
  const B = a.sessions.find((s) => s.id !== A).id as string;
  await a.waitFor("turn B", () => a.turnEnds(B) >= 1);
  const sumB = a.sessions.find((s) => s.id === B);
  check(sumB.mounts.length === 1 && sumB.cwd === sumB.mounts[0].worktree, "single-repo session: cwd is the worktree itself");
  a.send({ t: "files", session: B });
  await a.waitFor("files B", () => !!a.files[B]);
  check(a.files[B]!.includes("README.md") && !a.files[B]!.some((f) => f.includes("/")), "single-repo paths are not qualified", a.files[B]!.join(","));
  await a.expectError("a repo can only be mounted once", () => a.send({ t: "create", repoIds: [backId, backId] }), "only be mounted once");
  await a.expectError("a session needs a repository", () => a.send({ t: "create", repoIds: [] }), "at least one repository");

  // ---- 6. restart: everything is restored
  a.ws.close();
  daemon.kill("SIGINT");
  await exited(daemon);
  daemon = await startDaemon();
  a = await connect();
  await a.waitFor("restored", () => a.sessions.length === 2 && a.repos.length === 2 && a.tasks.length === 1);
  // a session whose agent was running at shutdown is resumed by the daemon on its own (sessions.resumeOnStart): wait until it settles
  await a.waitFor("session settled after restart", () => ["idle", "suspended", "failed"].includes(a.sessions.find((s) => s.id === A)?.state ?? ""), 60_000);
  const rA = a.sessions.find((s) => s.id === A);
  check(rA.mounts.length === 2 && (rA.state === "suspended" || rA.state === "idle") && rA.taskId === taskId, "multi-repo session restored (mounts, task)", `(${rA.state})`);
  const turnsBefore = a.turnEnds(A);
  a.send({ t: "prompt", session: A, text: "What does front/greet.txt contain? Answer with just its content." });
  await a.waitFor("resumed turn", () => a.turnEnds(A) > turnsBefore, 120_000);
  const lastText = (a.events[A] ?? [])
    .filter((e) => e.kind === "update" && e.data?.sessionUpdate === "agent_message_chunk")
    .map((e) => e.data.content?.text ?? "")
    .join("");
  check(/ui/i.test(lastText), "resumed agent still sees both repositories");

  // ---- 7. task bookkeeping
  a.send({ t: "session_task", session: B, taskId: null });
  await a.waitFor("detached", () => a.sessions.find((s) => s.id === B)?.taskId === undefined);
  check(true, "session detached from its task");
  a.send({ t: "task_update", id: taskId, status: "done", title: "Greeting feature (done)" });
  await a.waitFor("task done", () => a.tasks[0]?.status === "done");
  a.send({ t: "task_delete", id: taskId });
  await a.waitFor("task deleted", () => a.tasks.length === 0 && a.sessions.find((s) => s.id === A)?.taskId === undefined);
  check(true, "deleting a task keeps its sessions (detached)");

  // ---- 8. cleanup really removes every worktree and branch
  const mountsA = rA.mounts as { worktree: string }[];
  a.send({ t: "close", session: A, remove: true });
  await a.waitFor("A removed", () => !a.sessions.some((s) => s.id === A));
  await new Promise((r) => setTimeout(r, 500));
  check(mountsA.every((m) => !existsSync(m.worktree)) && !existsSync(path.join(dataDir, "sessions", A)), "worktrees and session folder removed");
  check(!git(back, "branch", "--list", `maalem/${A}`).trim() && !git(front, "branch", "--list", `maalem/${A}`).trim(), "session branch deleted in both repos");
  a.ws.close();
} catch (e) {
  failures++;
  log("ERROR", e);
} finally {
  daemon.kill("SIGINT");
  await exited(daemon);
}
console.log(failures === 0 ? "\nALL CHECKS PASSED" : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
