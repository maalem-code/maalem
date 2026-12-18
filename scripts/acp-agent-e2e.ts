// A session driven by an agent that is not Claude, declared through acp-custom. No model needed: the agent is a
// scripted ACP server (packages/daemon/fixtures/scripted-agent.ts). It proves the core knows no agent by name:
// agent listing, session, permission prompt, file write through the client, diff, refusal, resume after restart.
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import WebSocket from "ws";

const PORT = 4380 + Math.floor(Math.random() * 8);
const root = mkdtempSync(path.join(os.tmpdir(), "maalem-acp-"));
const dataDir = path.join(root, "data");
const repo = path.join(root, "app");
mkdirSync(dataDir, { recursive: true });
mkdirSync(repo);
const git = (...a: string[]) => execFileSync("git", ["-C", repo, ...a], { encoding: "utf8" });
git("init", "-q", "-b", "main");
git("config", "user.email", "t@example.test");
git("config", "user.name", "t");
writeFileSync(path.join(repo, "README.md"), "# app\n");
git("add", ".");
git("commit", "-q", "-m", "init");
writeFileSync(
  path.join(dataDir, "config.json"),
  JSON.stringify({ extensions: { config: { "acp-custom": { agents: [{ id: "scripted", label: "Scripted agent", command: "bun", args: [path.resolve("packages/daemon/fixtures/scripted-agent.ts")] }] } } } }),
);

let failed = 0;
const check = (ok: boolean, what: string, extra = "") => (console.log(`${ok ? "PASS" : "FAIL"}  ${what}${ok ? "" : ` ${extra}`}`), ok || failed++);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

function startDaemon(): Promise<ChildProcess> {
  const child = spawn("bun", ["packages/daemon/src/main.ts"], { env: { ...process.env, PORT: String(PORT), MAALEM_DATA: dataDir, MAALEM_OWNER: "Tester" }, stdio: ["ignore", "pipe", "inherit"] });
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("daemon did not start")), 20_000);
    child.stdout!.on("data", (d) => String(d).includes("maalem daemon") && (clearTimeout(t), resolve(child)));
  });
}
const stop = (c: ChildProcess) => new Promise<void>((r) => (c.once("exit", () => r()), c.kill("SIGINT")));

class Page {
  ws: WebSocket;
  events: Record<string, { seq: number; kind: string; data: any }[]> = {};
  sessions: any[] = [];
  extensions: any;
  workspaces: any[] = [];
  repos: any[] = [];
  diffs: Record<string, string> = {};
  errors: string[] = [];
  autoAnswer: "allow" | "deny" = "allow";
  constructor() {
    const token = readFileSync(path.join(dataDir, "owner.token"), "utf8").trim();
    this.ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`, { headers: { authorization: `Bearer ${token}` } });
    this.ws.on("message", (raw) => {
      const m = JSON.parse(String(raw));
      if (m.t === "sessions") this.sessions = m.list;
      else if (m.t === "extensions") this.extensions = m;
      else if (m.t === "workspaces") this.workspaces = m.list;
      else if (m.t === "repos") this.repos = m.list;
      else if (m.t === "diff") this.diffs[m.session] = m.parts.map((p: any) => p.diff).join("");
      else if (m.t === "error") this.errors.push(m.message);
      else if (m.t === "event") {
        (this.events[m.session] ??= []).push(m.ev);
        if (m.ev.kind === "permission") {
          const opt = m.ev.data.options.find((o: any) => (this.autoAnswer === "allow" ? o.kind === "allow_once" : o.kind === "reject_once"));
          this.send({ t: "permission", session: m.session, id: m.ev.data.id, optionId: opt.optionId });
        }
      }
    });
  }
  opened = () => new Promise<void>((r) => this.ws.once("open", () => r()));
  send = (o: unknown) => this.ws.send(JSON.stringify(o));
  async until(what: string, pred: () => boolean, ms = 20_000) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (pred()) return;
      await wait(100);
    }
    throw new Error(`timeout waiting for: ${what}`);
  }
  turnEnds = (sid: string) => (this.events[sid] ?? []).filter((e) => e.kind === "turn_end").length;
  said = (sid: string) => (this.events[sid] ?? []).filter((e) => e.kind === "update" && e.data.sessionUpdate === "agent_message_chunk").map((e) => e.data.content.text).join("");
}

let daemon = await startDaemon();
try {
  let p = new Page();
  await p.opened();
  p.send({ t: "workspace_create", name: "demo" });
  await p.until("workspace", () => p.workspaces.length > 0);
  const ws = p.workspaces[0];
  p.send({ t: "workspace_add_repo", id: ws.id, path: repo });
  p.send({ t: "hello", workspaceId: ws.id, cursors: {} });
  await p.until("agents list", () => p.extensions?.agents?.some((a: any) => a.id === "scripted"));
  check(p.extensions.agents.some((a: any) => a.id === "scripted" && a.available !== false), "the declared agent is listed next to Claude Code");
  await p.until("repo registered", () => p.workspaces[0].repoIds.length === 1);

  p.send({ t: "create", workspaceId: ws.id, agent: "scripted" });
  await p.until("session", () => p.sessions.length === 1 && p.sessions[0].state === "idle");
  const sid = p.sessions[0].id;
  check(p.sessions[0].agent === "scripted", "the session runs the scripted agent");

  p.send({ t: "prompt", session: sid, text: "hello there" });
  await p.until("echo", () => p.turnEnds(sid) === 1);
  check(p.said(sid) === "echo: hello there", "a plain prompt gets the agent's answer in the transcript", p.said(sid));

  p.send({ t: "prompt", session: sid, text: "write notes/a.txt written by a non-Claude agent" });
  await p.until("write turn", () => p.turnEnds(sid) === 2);
  check((p.events[sid] ?? []).some((e) => e.kind === "permission"), "the agent's permission request reaches the page");
  check(p.said(sid).includes("Wrote notes/a.txt."), "the agent's final message is in the transcript");
  p.send({ t: "diff", session: sid });
  await p.until("diff", () => !!p.diffs[sid]);
  check(p.diffs[sid]!.includes("notes/a.txt") && p.diffs[sid]!.includes("+written by a non-Claude agent"), "the file written through the client shows in the session's diff");
  check(!existsFile(path.join(repo, "notes/a.txt")), "the main checkout is untouched (the write went to the worktree)");

  p.autoAnswer = "deny";
  p.send({ t: "prompt", session: sid, text: "write notes/b.txt should not exist" });
  await p.until("refused turn", () => p.turnEnds(sid) === 3);
  p.send({ t: "diff", session: sid });
  await wait(600);
  check(!p.diffs[sid]!.includes("notes/b.txt"), "a refused permission writes nothing");

  // restart: the session is restored; the agent has no resume, a new agent session is opened and still works
  p.ws.close();
  await stop(daemon);
  daemon = await startDaemon();
  p = new Page();
  await p.opened();
  p.send({ t: "hello", workspaceId: ws.id, cursors: {} });
  await p.until("restored", () => p.sessions.some((s: any) => s.id === sid));
  check(p.sessions.find((s: any) => s.id === sid).agent === "scripted", "after a restart the session is restored with its agent");
  p.send({ t: "resume", session: sid });
  await p.until("resumed idle", () => p.sessions.find((s: any) => s.id === sid)?.state === "idle");
  p.send({ t: "prompt", session: sid, text: "again" });
  await p.until("answer after restart", () => p.turnEnds(sid) >= 1 && p.said(sid).endsWith("echo: again"), 20_000);
  check(true, "the restored session answers again");
} catch (e) {
  failed++;
  console.log(`FAIL  ${(e as Error).message}`);
} finally {
  await stop(daemon).catch(() => {});
}
function existsFile(f: string) {
  try {
    readFileSync(f);
    return true;
  } catch {
    return false;
  }
}
console.log(failed ? `\n${failed} CHECK(S) FAILED` : "\nALL CHECKS PASSED");
process.exit(failed ? 1 : 0);
