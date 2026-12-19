// A page only receives the sessions/tasks of the workspace it opened. No agent needed (tasks and workspaces only).
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import WebSocket from "ws";

const PORT = 4390 + Math.floor(Math.random() * 8);
const root = mkdtempSync(path.join(os.tmpdir(), "maalem-scope-"));
const dataDir = path.join(root, "data");
let failed = 0;
const check = (ok: boolean, what: string, extra = "") => (console.log(`${ok ? "PASS" : "FAIL"}  ${what}${ok ? "" : ` ${extra}`}`), ok || failed++);

const daemon: ChildProcess = spawn("bun", ["packages/daemon/src/main.ts"], { env: { ...process.env, PORT: String(PORT), MAALEM_DATA: dataDir, MAALEM_OWNER: "Tester" }, stdio: ["ignore", "pipe", "inherit"] });
await new Promise<void>((resolve, reject) => {
  const t = setTimeout(() => reject(new Error("daemon did not start")), 20_000);
  daemon.stdout!.on("data", (d) => String(d).includes("maalem daemon") && (clearTimeout(t), resolve()));
});
const token = readFileSync(path.join(dataDir, "owner.token"), "utf8").trim();

class Page {
  ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`, { headers: { authorization: `Bearer ${token}` } });
  tasks: { id: string; title: string; workspaceId?: string }[] = [];
  workspaces: { id: string; name: string }[] = [];
  repos: { id: string; path: string }[] = [];
  errors: string[] = [];
  ext: { type: string }[] = [];
  constructor() {
    this.ws.on("message", (raw) => {
      const m = JSON.parse(String(raw));
      if (m.t === "tasks") this.tasks = m.list;
      if (m.t === "workspaces") this.workspaces = m.list;
      if (m.t === "repos") this.repos = m.list;
      if (m.t === "error") this.errors.push(m.message);
      if (m.t === "ext") this.ext.push(m);
    });
  }
  opened = () => new Promise<void>((r) => this.ws.once("open", () => r()));
  send = (o: unknown) => this.ws.send(JSON.stringify(o));
}
const wait = (ms = 400) => new Promise((r) => setTimeout(r, ms));
try {
  const admin = new Page();
  await admin.opened();
  admin.send({ t: "workspace_create", name: "alpha" });
  admin.send({ t: "workspace_create", name: "beta" });
  await wait();
  const [wa, wb] = [admin.workspaces.find((w) => w.name === "alpha")!, admin.workspaces.find((w) => w.name === "beta")!];
  check(!!wa && !!wb, "two workspaces created");
  admin.send({ t: "task_create", title: "task A", description: "", repoIds: [], workspaceId: wa.id });
  admin.send({ t: "task_create", title: "task B", description: "", repoIds: [], workspaceId: wb.id });
  await wait();

  const pa = new Page();
  await pa.opened();
  pa.send({ t: "hello", workspaceId: wa.id, cursors: {} });
  const pb = new Page();
  await pb.opened();
  pb.send({ t: "hello", workspaceId: wb.id, cursors: {} });
  const all = new Page();
  await all.opened();
  all.send({ t: "hello", cursors: {} });
  await wait();
  check(pa.tasks.map((t) => t.title).join() === "task A", "page on alpha only gets alpha's tasks", JSON.stringify(pa.tasks));
  check(pb.tasks.map((t) => t.title).join() === "task B", "page on beta only gets beta's tasks");
  check(all.tasks.length === 2, "a page without scope (script) still gets everything");
  check(pa.workspaces.length === 2, "the workspace list stays global (the selector needs it)");

  admin.send({ t: "task_create", title: "task A2", description: "", repoIds: [], workspaceId: wa.id });
  await wait();
  check(pa.tasks.length === 2 && pb.tasks.length === 1, "a new task reaches only the pages of its workspace");

  pa.send({ t: "hello", workspaceId: wb.id, cursors: {} });
  await wait();
  check(pa.tasks.map((t) => t.title).join() === "task B", "switching workspace re-scopes the page");

  // a page built for another protocol version is told so and gets no workspace data
  const old = new Page();
  await old.opened();
  const seen: string[] = [];
  old.ws.on("message", (raw) => seen.push(JSON.parse(String(raw)).t));
  old.send({ t: "hello", protocol: 999, cursors: {} });
  await wait();
  admin.send({ t: "task_create", title: "task after", description: "", repoIds: [], workspaceId: wa.id });
  await wait();
  check(seen.includes("incompatible"), "a page with another protocol version is told it is incompatible");
  check(old.tasks.length === 0, "…and receives no workspace data (its task list stays empty)");

  // extensions only see the repositories of the page's workspace
  const repoDir = path.join(root, "repo-a");
  execFileSync("git", ["init", "-q", repoDir]);
  execFileSync("git", ["-C", repoDir, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "init"]);
  admin.send({ t: "workspace_add_repo", id: wa.id, path: repoDir });
  await wait(800);
  const repoId = admin.repos.find((r) => r.path.endsWith("repo-a"))?.id;
  check(!!repoId, "a repository was added to alpha");
  pa.send({ t: "hello", workspaceId: wa.id, cursors: {} });
  pb.send({ t: "hello", workspaceId: wb.id, cursors: {} });
  await wait();
  pa.send({ t: "ext", ext: "git", type: "log", data: { repo: repoId, limit: 5, skip: 0 } });
  pb.send({ t: "ext", ext: "git", type: "log", data: { repo: repoId, limit: 5, skip: 0 } });
  await wait(1200);
  check(pa.ext.some((e) => e.type === "log") && pa.errors.length === 0, "an extension serves the repositories of the page's workspace", pa.errors.join());
  check(pb.ext.length === 0 && pb.errors.some((e) => /unknown repository/.test(e)), "…and refuses another workspace's repository", pb.errors.join());
} finally {
  daemon.kill("SIGINT");
}
console.log(failed ? `\n${failed} CHECK(S) FAILED` : "\nALL CHECKS PASSED");
process.exit(failed ? 1 : 0);
