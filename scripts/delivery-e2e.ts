// Delivery of a task: order, commit, push, pull request (fake gh), local merge (real agents, real git, local bare remotes).
// usage: bun scripts/delivery-e2e.ts
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import WebSocket from "ws";

const PORT = 4398;
const root = mkdtempSync(path.join(os.tmpdir(), "maalem-delivery-"));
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
const bare = (name: string, repo: string) => {
  const b = path.join(root, `${name}.git`);
  execFileSync("git", ["init", "-q", "--bare", b]);
  git(repo, "remote", "add", "origin", b);
  return b;
};
const backRemote = bare("back", back);
const frontRemote = bare("front", front);
const ghLog = path.join(root, "gh.log");
const fakeGh = path.join(root, "fake-gh.sh");
writeFileSync(fakeGh, `#!/bin/sh\necho "$PWD :: $*" >> "${ghLog}"\necho https://github.com/acme/$(basename $(dirname "$PWD"))/pull/1\n`);
execFileSync("chmod", ["+x", fakeGh]);
const notGit = path.join(root, "plain");
execFileSync("mkdir", ["-p", notGit]);

function startDaemon(): Promise<ChildProcess> {
  const child = spawn("bun", ["packages/daemon/src/main.ts"], {
    env: { ...process.env, PORT: String(PORT), MAALEM_DATA: dataDir, MAALEM_GH: fakeGh, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' },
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
  delivery: Record<string, any[]> = {};
  files: Record<string, string[]> = {};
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
      else if (m.t === "delivery") this.delivery[m.taskId] = m.items;
      else if (m.t === "files") this.files[m.session] = m.files;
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


const bg = (cwd: string, ...a: string[]) => git(cwd, ...a).trim();
let daemon = await startDaemon();
try {
  const c = await connect();
  c.send({ t: "repo_add", path: back });
  c.send({ t: "repo_add", path: front });
  await c.waitFor("repos", () => c.repos.length === 2);
  const backId = c.repos.find((r) => r.name === "back").id as string;
  const frontId = c.repos.find((r) => r.name === "front").id as string;
  c.send({ t: "task_create", title: "Greeting", description: "", repoIds: [backId, frontId] });
  await c.waitFor("task", () => c.tasks.length === 1);
  const taskId = c.tasks[0].id as string;

  // front session is created FIRST, back second: the human then reorders so that back lands first
  c.send({ t: "create", taskId, repoIds: [frontId], prompt: "Create ui.txt containing exactly: ui. Do nothing else, do not commit." });
  await c.waitFor("front session", () => c.sessions.length === 1);
  const F = c.sessions[0].id as string;
  await c.waitFor("front turn", () => c.turnEnds(F) >= 1);
  c.send({ t: "create", taskId, repoIds: [backId], prompt: "Create api.txt containing exactly: api. Do nothing else, do not commit." });
  await c.waitFor("back session", () => c.sessions.length === 2);
  const B = c.sessions.find((s) => s.id !== F).id as string;
  await c.waitFor("back turn", () => c.turnEnds(B) >= 1);

  const items = async () => {
    c.delivery[taskId] = undefined as any;
    c.send({ t: "delivery_inspect", taskId });
    await c.waitFor("delivery", () => !!c.delivery[taskId]);
    return c.delivery[taskId]!;
  };
  const item = async (sid: string) => (await items()).find((i) => i.session === sid)!;

  // ---- 1. inspection
  let list = await items();
  check(list.length === 2 && list[0].session === F && list[1].session === B, "items follow creation order by default (front first)");
  check(list.every((i) => i.dirty && i.ahead === 0 && i.mergeable === "clean" && i.state === "open" && i.remotes.join() === "origin"), "both dirty, nothing committed, mergeable, one remote");
  check(list[1].blockedBy.length === 1 && list[1].blockedBy[0].session === F, "back is blocked by front");

  // ---- 2. reorder: back first
  c.send({ t: "task_order", taskId, order: [B, F] });
  await c.waitFor("reordered", () => c.delivery[taskId]?.[0]?.session === B);
  list = await items();
  check(list[0].session === B && list[0].blockedBy.length === 0 && list[1].blockedBy.length === 1, "reordering flips who blocks whom");
  await c.expectError("a non-listed session is not an error but unknown ids in a delivery call are", () => c.send({ t: "delivery_commit", session: "ghost", mount: "back", message: "x" }), "unknown session");

  // ---- 3. guards before anything is committed
  await c.expectError("push refuses uncommitted work", () => c.send({ t: "delivery_push", session: B, mount: "back" }), "commit the session's changes first");
  await c.expectError("pull request refuses an unpushed branch", () => c.send({ t: "delivery_pr", session: B, mount: "back", title: "t", body: "" }), "push the branch first");

  // ---- 4. commit + push both; front's PR is refused while back is not delivered
  c.send({ t: "delivery_commit", session: B, mount: "back", message: "API: greeting file" });
  c.send({ t: "delivery_commit", session: F, mount: "front", message: "UI: greeting file" });
  
  await new Promise((r) => setTimeout(r, 1500));
  let ib = await item(B);
  check(!ib.dirty && ib.ahead === 1, "back committed (one commit ahead, clean)");
  check(bg(back, "log", "-1", "--format=%s", `maalem/${B}`) === "API: greeting file", "commit message is the one the human gave");
  c.send({ t: "delivery_push", session: B, mount: "back" });
  c.send({ t: "delivery_push", session: F, mount: "front" });
  await new Promise((r) => setTimeout(r, 2500));
  check(bg(backRemote, "branch", "--list", `maalem/${B}`).includes(`maalem/${B}`), "back branch is on its remote");
  check(bg(frontRemote, "branch", "--list", `maalem/${F}`).includes(`maalem/${F}`), "front branch is on its remote");
  check((await item(B)).state === "pushed", "state is pushed");
  await c.expectError("front's PR is refused while back is not delivered", () => c.send({ t: "delivery_pr", session: F, mount: "front", title: "UI", body: "" }), "earlier session of the task is not delivered");

  // ---- 5. back's PR first, then front's
  c.send({ t: "delivery_pr", session: B, mount: "back", title: "API: greeting", body: 'Body with "quotes" and $(touch /tmp/pwned) `x`' });
  
  await new Promise((r) => setTimeout(r, 1500));
  ib = await item(B);
  check(ib.state === "pr" && /pull\/1$/.test(ib.prUrl ?? ""), "back has a PR url", ib.prUrl);
  const ghCalls = existsSync(ghLog) ? execFileSync("cat", [ghLog], { encoding: "utf8" }) : "";
  check(ghCalls.includes(`--head maalem/${B}`) && ghCalls.includes("--title API: greeting"), "gh got the branch and title");
  check(!existsSync("/tmp/pwned"), "shell metacharacters in the body were not executed");
  check((await item(F)).blockedBy.length === 0, "front is unblocked once back has its PR");
  c.send({ t: "delivery_pr", session: F, mount: "front", title: "UI: greeting", body: "Depends on the API PR" });
  await new Promise((r) => setTimeout(r, 1500));
  check((await item(F)).state === "pr", "front PR opened");
  await c.expectError("a second PR is refused", () => c.send({ t: "delivery_pr", session: F, mount: "front", title: "again", body: "" }), "already open");

  // ---- 6. restart keeps the delivery state
  c.ws.close();
  daemon.kill("SIGINT");
  await exited(daemon);
  daemon = await startDaemon();
  const d = await connect();
  await d.waitFor("sessions back", () => d.sessions.length === 2);
  d.send({ t: "delivery_inspect", taskId });
  await d.waitFor("delivery after restart", () => !!d.delivery[taskId]);
  const after = d.delivery[taskId]!;
  check(after[0].session === B && after.every((i) => i.state === "pr" && i.prUrl), "order, PR state and urls survive a restart");

  // ---- 7. local merge path on a third session (back repo), conflict-free, then a conflicting one
  d.send({ t: "create", taskId, repoIds: [backId], prompt: "Create local.txt containing exactly: local. Do nothing else, do not commit." });
  await d.waitFor("third session", () => d.sessions.length === 3);
  const L = d.sessions.find((s) => ![F, B].includes(s.id)).id as string;
  await d.waitFor("third turn", () => d.turnEnds(L) >= 1);
  d.send({ t: "delivery_commit", session: L, mount: "back", message: "local feature" });
  await new Promise((r) => setTimeout(r, 1500));
  const head0 = bg(back, "rev-parse", "HEAD");
  d.send({ t: "delivery_merge", session: L, mount: "back", message: "Merge local feature" });
  
  await new Promise((r) => setTimeout(r, 2000));
  check(existsSync(path.join(back, "local.txt")) && bg(back, "rev-parse", "HEAD") !== head0, "local merge landed in the source checkout");
  check(bg(back, "log", "-1", "--format=%s") === "Merge local feature", "merge commit carries the human's message");
  d.send({ t: "delivery_inspect", taskId });
  await new Promise((r) => setTimeout(r, 800));
  check(d.delivery[taskId]!.find((i) => i.session === L)!.state === "merged", "state is merged");
  check(!existsSync(path.join(back, "api.txt")), "the PR'd session's file is NOT in the source checkout (only the merged one)");
  await d.expectError("merging twice is refused", () => d.send({ t: "delivery_merge", session: L, mount: "back", message: "again" }), "already merged");
  d.ws.close();
} finally {
  daemon.kill("SIGINT");
}
log(failures ? `${failures} CHECK(S) FAILED` : "ALL CHECKS PASSED");
process.exit(failures ? 1 : 0);
