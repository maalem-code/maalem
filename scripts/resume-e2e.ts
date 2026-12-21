// Restart test: sessions must survive a daemon restart (clean and hard kill) and the agent must still
// remember the conversation after `session/resume`.
// usage: bun scripts/resume-e2e.ts <git-repo-path>
import { type ChildProcess, spawn } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import WebSocket from "ws";

const repo = process.argv[2];
if (!repo) throw new Error("usage: resume-e2e.ts <git-repo-path>");
const PORT = 4399;
const dataDir = mkdtempSync(path.join(os.tmpdir(), "maalem-resume-"));
const t0 = Date.now();
const log = (...a: unknown[]) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...a);
let failures = 0;
const check = (ok: boolean, what: string, extra = "") => {
  if (!ok) failures++;
  log(ok ? "PASS" : "FAIL", what, extra);
};

// ---------- helpers ----------
function startDaemon(): Promise<ChildProcess> {
  const child = spawn("bun", ["packages/daemon/src/main.ts", `--repo=${repo}`], {
    env: { ...process.env, PORT: String(PORT), MAALEM_DATA: dataDir },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stderr!.on("data", (d) => process.stderr.write(`  [daemon] ${d}`));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("daemon did not start")), 20_000);
    child.stdout!.on("data", (d) => {
      if (String(d).includes("maalem daemon")) {
        log("daemon up:", String(d).trim());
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
  diffs: Record<string, string> = {};
  ws: WebSocket;
  autoApprove = true;
  constructor() {
    this.ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`, { headers: { authorization: `Bearer ${readFileSync(path.join(dataDir, "owner.token"), "utf8").trim()}` } });
    this.ws.on("message", (raw) => {
      const m = JSON.parse(String(raw));
      if (m.t === "sessions") this.sessions = m.list;
      else if (m.t === "diff") this.diffs[m.session] = m.parts.map((p: any) => p.diff).join("");
      else if (m.t === "error") log("daemon error:", m.message);
      else if (m.t === "events") (this.events[m.session] ??= []).push(...m.list); // the replay arrives in batches
      else if (m.t === "event") {
        (this.events[m.session] ??= []).push(m.ev);
        if (m.ev.kind === "permission" && this.autoApprove) {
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
  has(sid: string, kind: string, after = 0) {
    return (this.events[sid] ?? []).some((e) => e.seq > after && e.kind === kind);
  }
  last(sid: string) {
    return (this.events[sid] ?? []).at(-1)?.seq ?? 0;
  }
  agentText(sid: string, after: number) {
    return (this.events[sid] ?? [])
      .filter((e) => e.seq > after && e.kind === "update" && e.data.sessionUpdate === "agent_message_chunk")
      .map((e) => e.data.content?.text ?? "")
      .join("");
  }
  close() {
    this.ws.close();
  }
}

// ---------- scenario ----------
const foreignAgents = await pgrep(); // agents of other daemons on this machine (the maintainer's own): not ours to judge
let daemon = await startDaemon();
let c = new Client();
await c.ready();
c.send({ t: "hello", cursors: {} });

log("== phase 1: create a session and give the agent something to remember");
c.send({
  t: "create",
  repo,
  prompt: "Remember this secret word for later: pamplemousse. Create a file memo.txt containing exactly that word. Reply with just OK.",
});
await c.waitFor("session listed", () => c.sessions.length === 1);
const sid = c.sessions[0].id as string;
await c.waitFor("turn_end", () => c.has(sid, "turn_end"));
const before = c.last(sid);
log(`session ${sid} has ${before} events`);
// this script checks what a restart leaves behind, so the daemon must not bring the session back by itself (the default)
c.send({ t: "setting_set", scope: "workspace", key: "sessions.resumeOnStart", value: false, workspaceId: c.sessions[0].workspaceId });
await new Promise((r) => setTimeout(r, 500));

log("== phase 2: clean shutdown (SIGINT) and restart");
c.close();
daemon.kill("SIGINT");
await exited(daemon);
daemon = await startDaemon();
c = new Client();
await c.ready();
c.send({ t: "hello", cursors: {} });
await c.waitFor("session restored", () => c.sessions.length === 1);
let s = c.sessions[0];
await new Promise((r) => setTimeout(r, 800)); // let the replay land
check(s.id === sid, "same session id after restart");
check(s.state === "suspended", "state is suspended", `(got ${s.state})`);
check(s.resumable === true, "session is resumable");
check((c.events[sid]?.length ?? 0) >= before, "event history replayed from SQLite", `(${c.events[sid]?.length} >= ${before})`);
c.send({ t: "diff", session: sid });
await c.waitFor("diff", () => sid in c.diffs, 10_000);
check(c.diffs[sid]!.includes("memo.txt"), "worktree + diff survived (memo.txt present)");

log("== phase 3: prompt a suspended session -> auto resume, agent must remember");
let mark = c.last(sid);
c.send({ t: "prompt", session: sid, text: "What was the secret word I asked you to remember? Answer with the word only." });
await c.waitFor("turn_end after resume", () => c.has(sid, "turn_end", mark));
const answer = c.agentText(sid, mark);
log("agent answered:", JSON.stringify(answer.trim()));
check(c.has(sid, "session_resumed", mark), "session/resume was used");
check(!c.has(sid, "context_lost", mark), "no context lost");
check(/pamplemousse/i.test(answer), "agent remembers the secret word");

log("== phase 4: hard kill (SIGKILL) while an approval is pending");
c.autoApprove = false;
mark = c.last(sid);
c.send({ t: "prompt", session: sid, text: "Use the Write tool (not the shell) to create other.txt containing: x" });
await c.waitFor("approval pending", () => c.has(sid, "permission", mark));
const agentPidsBefore = (await pgrep()).filter((p) => !foreignAgents.includes(p));
c.close();
daemon.kill("SIGKILL");
await exited(daemon);
daemon = await startDaemon();
c = new Client();
await c.ready();
c.send({ t: "hello", cursors: {} });
await c.waitFor("session restored", () => c.sessions.length === 1);
await new Promise((r) => setTimeout(r, 800));
s = c.sessions[0];
check(s.state === "suspended", "after crash: suspended", `(got ${s.state})`);
check(s.pendingApprovals === 0, "orphan approval was closed");
check(c.has(sid, "interrupted"), "interrupted turn recorded");
const orphans = (await pgrep()).filter((p) => agentPidsBefore.includes(p));
check(orphans.length === 0, "no orphan agent process left after SIGKILL", orphans.length ? `(pids ${orphans})` : "");

log("== phase 5: the crashed session still works");
mark = c.last(sid);
c.send({ t: "prompt", session: sid, text: "Reply with the single word: alive" });
await c.waitFor("turn_end", () => c.has(sid, "turn_end", mark));
check(/alive/i.test(c.agentText(sid, mark)), "session answers after a crash + resume");

c.close();
daemon.kill("SIGINT");
await exited(daemon);
log(failures ? `${failures} FAILURE(S)` : "ALL CHECKS PASSED", `(data dir: ${dataDir})`);
process.exit(failures ? 1 : 0);

async function pgrep(): Promise<number[]> {
  const p = spawn("pgrep", ["-f", "claude-agent-acp"]);
  let out = "";
  p.stdout.on("data", (d) => (out += d));
  await new Promise((r) => p.on("close", r));
  return out.split("\n").map(Number).filter(Boolean);
}
