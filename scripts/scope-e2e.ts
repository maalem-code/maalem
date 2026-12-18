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
  constructor() {
    this.ws.on("message", (raw) => {
      const m = JSON.parse(String(raw));
      if (m.t === "tasks") this.tasks = m.list;
      if (m.t === "workspaces") this.workspaces = m.list;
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
} finally {
  daemon.kill("SIGINT");
}
console.log(failed ? `\n${failed} CHECK(S) FAILED` : "\nALL CHECKS PASSED");
process.exit(failed ? 1 : 0);
