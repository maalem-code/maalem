// Preview panel against a real daemon (no LLM call): local servers of a session, docker (read-only here), OpenAPI, HTTP client fence.
// usage: bun scripts/preview-e2e.ts
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import WebSocket from "ws";

const PORT = 4400;
const root = mkdtempSync(path.join(os.tmpdir(), "maalem-preview-"));
const dataDir = path.join(root, "data");
const t0 = Date.now();
const log = (...a: unknown[]) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...a);
let failures = 0;
const check = (ok: boolean, what: string, extra = "") => {
  if (!ok) failures++;
  log(ok ? "PASS" : "FAIL", what, extra);
};
const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-c", "user.name=machine", "-c", "user.email=machine@host", ...a], { cwd, encoding: "utf8" }).trim();
const repo = path.join(root, "app");
execFileSync("mkdir", ["-p", repo]);
git(repo, "init", "-q");
writeFileSync(path.join(repo, "README.md"), "# app\n");
git(repo, "add", ".");
git(repo, "commit", "-q", "-m", "init");
const repoRoot = git(repo, "rev-parse", "--show-toplevel");

function startDaemon(extra: Record<string, string> = {}): Promise<ChildProcess> {
  const child = spawn("bun", ["packages/daemon/src/main.ts"], { env: { ...process.env, PORT: String(PORT), MAALEM_DATA: dataDir, MAALEM_OWNER: "Lionel", ...extra }, stdio: ["ignore", "pipe", "pipe"] });
  child.stderr!.on("data", (d) => process.stderr.write(`  [daemon] ${d}`));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("daemon did not start")), 20_000);
    let out = "";
    child.stdout!.on("data", (d) => {
      out += d;
      (child as any).out = out;
      if (out.includes("maalem daemon")) (clearTimeout(timer), resolve(child));
    });
  });
}
const stop = (c: ChildProcess) => new Promise<void>((r) => (c.once("exit", () => r()), c.kill("SIGINT")));
const base = `http://127.0.0.1:${PORT}`;
const post = (p: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(base + p, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

class Client {
  ws: WebSocket;
  me: any;
  users: any[] = [];
  sessions: any[] = [];
  comments: Record<string, any[]> = {};
  previews: Record<string, any> = {};
  repoFiles: any;
  dirs: any;
  workspaces: any[] = [];
  events: Record<string, any[]> = {};
  quota?: any[];
  repoFile: any;
  repos: any[] = [];
  logs: any[] = [];
  specs: any[] = [];
  responses: Record<string, any> = {};
  handoffs: any[] = [];
  tokens: any[] = [];
  errors: string[] = [];
  closeCode?: number;
  constructor(auth: { token?: string; cookie?: string; origin?: string }) {
    const headers: Record<string, string> = {};
    if (auth.token) headers.authorization = `Bearer ${auth.token}`;
    if (auth.cookie) headers.cookie = auth.cookie;
    if (auth.origin) headers.origin = auth.origin;
    this.ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`, { headers });
    this.ws.on("message", (raw) => {
      const m = JSON.parse(String(raw));
      if (m.t === "me") this.me = m.user;
      else if (m.t === "repos") this.repos = m.list;
      else if (m.t === "users") this.users = m.list;
      else if (m.t === "sessions") this.sessions = m.list;
      else if (m.t === "comments") this.comments[m.session] = m.list;
      else if (m.t === "dir_list") this.dirs = m;
      else if (m.t === "workspaces") this.workspaces = m.list;
      else if (m.t === "event") (this.events[m.session] ??= []).push(m.ev);
      else if (m.t === "quota") this.quota = m.pools;
      else if (m.t === "repo_files") this.repoFiles = m;
      else if (m.t === "repo_file") this.repoFile = m;
      else if (m.t === "preview") this.previews[m.session] = m;
      else if (m.t === "container_logs") this.logs.push(m);
      else if (m.t === "api_spec") this.specs.push(m);
      else if (m.t === "api_response") this.responses[m.id] = m;
      else if (m.t === "user_token") this.tokens.push(m);
      else if (m.t === "error") this.errors.push(m.message);
    });
    this.ws.on("close", (code) => (this.closeCode = code));
  }
  opened() {
    return new Promise<boolean>((r) => {
      this.ws.once("open", () => r(true));
      this.ws.once("unexpected-response", () => r(false));
      this.ws.once("error", () => r(false));
    });
  }
  send(o: unknown) {
    this.ws.send(JSON.stringify(o));
  }
  async waitFor(what: string, pred: () => boolean, ms = 30_000) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (pred()) return;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error(`timeout waiting for: ${what}`);
  }
  async expectError(what: string, action: () => void, needle: string) {
    this.errors.length = 0;
    action();
    await this.waitFor(what, () => this.errors.length > 0, 10_000);
    check(this.errors[0]!.includes(needle), what, `(${this.errors[0]})`);
  }
}


let daemon = await startDaemon();
const child: ChildProcess[] = [];
try {
  const token = readFileSync(path.join(dataDir, "owner.token"), "utf8").trim();
  const c = new Client({ token });
  await c.opened();
  c.send({ t: "repo_add", path: repoRoot });
  await new Promise((r) => setTimeout(r, 400));
  c.send({ t: "create", repo: repoRoot });
  await c.waitFor("session", () => c.sessions.length === 1);
  const S = c.sessions[0].id as string;
  await c.waitFor("idle", () => c.sessions.find((s) => s.id === S)?.state === "idle", 60_000);
  const wt = c.sessions[0].mounts[0].worktree as string;

  // ---- agent options: model / effort / mode, usage limits
  const lastOptions = () => [...(c.events[S] ?? [])].reverse().find((e) => e.kind === "update" && e.data?.sessionUpdate === "config_option_update")?.data.configOptions as any[] | undefined;
  await c.waitFor("config options", () => !!lastOptions(), 20_000);
  const model = lastOptions()!.find((o) => o.id === "model");
  check(!!model && model.options.length > 1, "the agent's model list is exposed", `current=${model?.currentValue}`);
  const other = model.options.find((o: any) => o.value !== model.currentValue && o.value !== "default");
  c.send({ t: "session_config", session: S, configId: "model", value: other.value });
  await c.waitFor("model change", () => lastOptions()!.find((o) => o.id === "model").currentValue === other.value, 20_000);
  check(true, "the model can be changed from Maalem", `${model.currentValue} -> ${other.value}`);
  c.send({ t: "session_config", session: S, configId: "model", value: model.currentValue });
  await c.waitFor("model restored", () => lastOptions()!.find((o) => o.id === "model").currentValue === model.currentValue, 20_000);
  c.send({ t: "session_config", session: S, configId: "effort", value: "low" });
  await c.waitFor("effort change", () => lastOptions()!.find((o) => o.id === "effort").currentValue === "low", 20_000);
  check(true, "the effort level can be changed");
  await c.expectError("an unknown option is refused by the agent", () => c.send({ t: "session_config", session: S, configId: "nope", value: "x" }), "");
  c.errors.length = 0;
  c.send({ t: "quota_status", session: S });
  await c.waitFor("quota", () => !!c.quota, 30_000);
  check(Array.isArray(c.quota), "the account's usage limits are readable", `${c.quota!.length} pool(s): ${c.quota!.map((p: any) => `${p.poolId}[${(p.meters ?? []).map((m: any) => m.meterId + ":" + m.usedPercent).join(",")}]`).join(" ")}`);

  // an "app" the agent would have started: a server whose working directory is the worktree, serving an OpenAPI document
  writeFileSync(path.join(wt, "openapi.yaml"), "openapi: 3.0.0\ninfo:\n  title: Demo\n  version: '1'\npaths:\n  /hello:\n    get:\n      summary: Say hello\n      parameters:\n        - {name: who, in: query, schema: {type: string, default: world}}\n");
  const app = spawn("bun", ["-e", `const s = Bun.serve({ port: 0, fetch: (r) => { const u = new URL(r.url); if (u.pathname === '/openapi.json') return Response.json({openapi:'3.0.0',info:{title:'Live',version:'2'},paths:{'/hello':{get:{summary:'hi'}}}}); return new Response('hello ' + (u.searchParams.get('who') ?? '?')); } }); console.log(s.port); setInterval(() => {}, 1000)`], { cwd: wt, stdio: ["ignore", "pipe", "ignore"] });
  child.push(app);
  const appPort = await new Promise<number>((r) => app.stdout!.once("data", (d) => r(Number(String(d).trim()))));
  // another one, elsewhere: must not be attributed to the session
  const stranger = spawn("bun", ["-e", "const s = Bun.serve({ port: 0, fetch: () => new Response('x') }); console.log(s.port); setInterval(() => {}, 1000)"], { cwd: root, stdio: ["ignore", "pipe", "ignore"] });
  child.push(stranger);
  const strangerPort = await new Promise<number>((r) => stranger.stdout!.once("data", (d) => r(Number(String(d).trim()))));

  // ---- 0. browsing a registered repository without any session
  await c.waitFor("repos", () => c.repos.length === 1);
  const repoId = c.repos[0].id as string;
  writeFileSync(path.join(repoRoot, "scratch.txt"), "not committed\n");
  c.send({ t: "repo_files", repo: repoId });
  await c.waitFor("repo files", () => !!c.repoFiles);
  check(c.repoFiles.files.includes("README.md") && c.repoFiles.files.includes("scratch.txt"), "a registered repository can be browsed", c.repoFiles.files.join(","));
  check(c.repoFiles.changed["scratch.txt"] === "A" && !("README.md" in c.repoFiles.changed), "uncommitted files are marked, committed ones are not");
  c.send({ t: "repo_file", repo: repoId, path: "README.md" });
  await c.waitFor("repo file", () => !!c.repoFile);
  check(c.repoFile.content === "# app\n", "file content is readable");
  await c.expectError("a path outside the repository is refused", () => c.send({ t: "repo_file", repo: repoId, path: "../../../../etc/hosts" }), "outside");
  await c.expectError("an unknown repository is refused", () => c.send({ t: "repo_files", repo: "nope" }), "unknown repository");

  // ---- 0a. workspaces
  await c.waitFor("workspaces", () => c.workspaces.length >= 1);
  check(c.workspaces.length === 1 && c.workspaces[0].repoIds.join() === repoId, "the default repository got a workspace", JSON.stringify(c.workspaces));
  c.send({ t: "workspace_create", name: "Second" });
  await c.waitFor("second workspace", () => c.workspaces.some((w: any) => w.name === "Second"));
  const second = c.workspaces.find((w: any) => w.name === "Second").id as string;
  await c.expectError("a duplicate workspace name is refused", () => c.send({ t: "workspace_create", name: "Second" }), "already exists");
  c.send({ t: "workspace_add_repo", id: second, path: repoRoot });
  await c.waitFor("repo added to workspace", () => c.workspaces.find((w: any) => w.id === second).repoIds.length === 1);
  check(c.workspaces.find((w: any) => w.id === second).repoIds[0] === repoId, "a repository is added to a workspace by path (no duplicate registration)");
  await c.expectError("a session needs a workspace with repositories", () => c.send({ t: "create", workspaceId: "nope" }), "unknown workspace");
  c.send({ t: "workspace_remove_repo", id: second, repoId });
  c.send({ t: "workspace_rename", id: second, name: "Renamed" });
  await c.waitFor("rename", () => c.workspaces.find((w: any) => w.id === second)?.name === "Renamed" && c.workspaces.find((w: any) => w.id === second).repoIds.length === 0);
  await c.expectError("an empty workspace cannot start a session", () => c.send({ t: "create", workspaceId: second }), "no repository");
  c.send({ t: "workspace_delete", id: second });
  await c.waitFor("delete", () => c.workspaces.length === 1);
  check(true, "a workspace is renamed, emptied and deleted");

  // ---- 0b. folder picker
  c.send({ t: "dir_list", path: path.dirname(repoRoot) });
  await c.waitFor("dir listing", () => !!c.dirs);
  const me = c.dirs.entries.find((e: any) => e.name === path.basename(repoRoot));
  check(!!me && me.isRepo === true && c.dirs.parent !== null, "the folder picker lists sub-folders and flags git repositories");
  check(c.dirs.entries.every((e: any) => !e.name.startsWith(".")), "hidden folders are not offered");
  await c.expectError("a missing folder is reported", () => c.send({ t: "dir_list", path: "/definitely/not/here" }), "ENOENT");

  // ---- 1. services
  c.send({ t: "preview_scan", session: S });
  await c.waitFor("preview", () => !!c.previews[S]);
  const pv = c.previews[S];
  check(pv.mine.some((p: any) => p.port === appPort), "the server started from the worktree is attributed to the session", JSON.stringify(pv.mine.map((p: any) => p.port)));
  check(!pv.mine.some((p: any) => p.port === strangerPort) && pv.others.some((p: any) => p.port === strangerPort), "a server started elsewhere is listed apart");
  check(![...pv.mine, ...pv.others].some((p: any) => p.port === PORT), "Maalem's own port is not offered");
  check(pv.docker.ok === true || typeof pv.docker.reason === "string", "docker state is reported (containers or a reason)", pv.docker.ok ? `${pv.docker.containers.length} container(s)` : pv.docker.reason);
  if (pv.docker.ok) {
    check(pv.docker.containers.every((k: any) => k.mine === false), "none of the machine's own containers is attributed to this session");
    const other = pv.docker.containers[0];
    if (other) {
      await c.expectError("logs of a container that is not the session's are refused", () => c.send({ t: "docker_logs", session: S, container: other.id }), "not started from this session");
      await c.expectError("so are stop/restart", () => c.send({ t: "docker_action", session: S, container: other.id, action: "stop" }), "not started from this session");
    }
  }
  await c.expectError("a malformed container id is refused", () => c.send({ t: "docker_logs", session: S, container: "--help" }), "invalid container id");

  // ---- 2. HTTP client
  const call = (id: string, url: string, extra: Record<string, unknown> = {}) => c.send({ t: "api_request", session: S, id, method: "GET", url, headers: [], ...extra });
  call("r1", `http://127.0.0.1:${appPort}/hello?who=maalem`);
  await c.waitFor("r1", () => !!c.responses.r1);
  check(c.responses.r1.result?.status === 200 && c.responses.r1.result.body === "hello maalem", "a request reaches the session's server and returns its answer", c.responses.r1.error);
  for (const [id, url, why] of [["r2", "http://169.254.169.254/latest/meta-data", "local addresses"], ["r3", "http://example.com/", "local addresses"], ["r4", `http://127.0.0.1:${PORT}/api/me`, "own port"], ["r5", "file:///etc/passwd", "http and https"]] as const) {
    call(id, url);
    await c.waitFor(id, () => !!c.responses[id]);
    check(!!c.responses[id].error?.includes(why), `refused: ${url}`, c.responses[id].error);
  }
  call("r6", "http://127.0.0.1:1/");
  await c.waitFor("r6", () => !!c.responses.r6);
  check(!!c.responses.r6.error?.includes("nothing is listening"), "a closed port is reported plainly");

  // ---- 3. OpenAPI: from a file of the worktree and from the running app
  c.send({ t: "api_load", session: S, source: "openapi.yaml" });
  await c.waitFor("spec file", () => c.specs.length === 1);
  check(c.specs[0].spec.title === "Demo" && c.specs[0].spec.operations[0].path === "/hello" && c.specs[0].spec.operations[0].params[0].example === "world", "YAML document read from the worktree and summarised");
  c.send({ t: "api_load", session: S, source: `http://localhost:${appPort}/openapi.json` });
  await c.waitFor("spec url", () => c.specs.length === 2);
  check(c.specs[1].spec.title === "Live", "JSON document fetched from the running app");
  await c.expectError("a path outside the worktree is refused", () => c.send({ t: "api_load", session: S, source: "../../../../etc/hosts" }), "");
  await c.expectError("a non-local URL is refused", () => c.send({ t: "api_load", session: S, source: "http://example.com/openapi.json" }), "local addresses");
  await c.expectError("a file that is not an OpenAPI document is refused", () => c.send({ t: "api_load", session: S, source: "README.md" }), "");

  c.ws.close();
} finally {
  for (const p of child) p.kill();
  daemon.kill("SIGINT");
}
log(failures ? `${failures} CHECK(S) FAILED` : "ALL CHECKS PASSED");
process.exit(failures ? 1 : 0);
