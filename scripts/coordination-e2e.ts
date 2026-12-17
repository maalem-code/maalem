// Coordination between the sessions of a task, with real agents: messages and contract proposals reach the human first,
// nothing crosses before approval, the human can edit, rejections are reported back, the contract is versioned.
// usage: bun scripts/coordination-e2e.ts
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import WebSocket from "ws";

const PORT = 4396;
const root = mkdtempSync(path.join(os.tmpdir(), "maalem-coord-"));
const dataDir = path.join(root, "data");
const t0 = Date.now();
const log = (...a: unknown[]) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...a);
let failures = 0;
const check = (ok: boolean, what: string, extra = "") => {
  if (!ok) failures++;
  log(ok ? "PASS" : "FAIL", what, extra);
};
function makeRepo(name: string): string {
  const dir = path.join(root, name);
  execFileSync("mkdir", ["-p", dir]);
  const g = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir });
  g("init", "-q");
  writeFileSync(path.join(dir, "README.md"), `# ${name}\n`);
  g("add", ".");
  g("commit", "-q", "-m", "init");
  return execFileSync("git", ["rev-parse", "--show-toplevel"], { cwd: dir, encoding: "utf8" }).trim();
}
const back = makeRepo("back");
const front = makeRepo("front");

function startDaemon(): Promise<ChildProcess> {
  const child = spawn("bun", ["packages/daemon/src/main.ts"], { env: { ...process.env, PORT: String(PORT), MAALEM_DATA: dataDir }, stdio: ["ignore", "pipe", "pipe"] });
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
  handoffs: any[] = [];
  contracts: Record<string, any[]> = {};
  errors: string[] = [];
  humanPermissions: { session: string; title: string }[] = [];
  ws: WebSocket;
  constructor() {
    this.ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`, { headers: { authorization: `Bearer ${readFileSync(path.join(dataDir, "owner.token"), "utf8").trim()}` } });
    this.ws.on("message", (raw) => {
      const m = JSON.parse(String(raw));
      if (m.t === "sessions") this.sessions = m.list;
      else if (m.t === "repos") this.repos = m.list;
      else if (m.t === "tasks") this.tasks = m.list;
      else if (m.t === "handoffs") this.handoffs = m.list;
      else if (m.t === "contract") this.contracts[m.taskId] = m.versions;
      else if (m.t === "error") this.errors.push(m.message);
      else if (m.t === "event") {
        (this.events[m.session] ??= []).push(m.ev);
        if (m.ev.kind === "permission") {
          // Everything is approved like a lenient human would, but we record what reached the human.
          this.humanPermissions.push({ session: m.session, title: String(m.ev.data.toolCall?.title ?? "") });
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
  async waitFor(what: string, pred: () => boolean, ms = 150_000) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (pred()) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`timeout waiting for: ${what}`);
  }
  turnEnds = (sid: string) => (this.events[sid] ?? []).filter((e) => e.kind === "turn_end").length;
  prompts = (sid: string) => (this.events[sid] ?? []).filter((e) => e.kind === "user_prompt").map((e) => String(e.data.text));
  agentText = (sid: string, fromSeq = 0) =>
    (this.events[sid] ?? [])
      .filter((e) => e.seq > fromSeq && e.kind === "update" && e.data?.sessionUpdate === "agent_message_chunk")
      .map((e) => e.data.content?.text ?? "")
      .join("");
  lastSeq = (sid: string) => (this.events[sid] ?? []).at(-1)?.seq ?? 0;
  pending = () => this.handoffs.filter((h) => h.status === "pending");
}
async function connect(): Promise<Client> {
  const c = new Client();
  (globalThis as any).__client = c;
  await c.ready();
  c.send({ t: "hello", cursors: {} });
  return c;
}

let daemon = await startDaemon();
try {
  let c = await connect();
  c.send({ t: "repo_add", path: back });
  c.send({ t: "repo_add", path: front });
  await c.waitFor("repos", () => c.repos.length === 2);
  const backId = c.repos.find((r) => r.name === "back").id;
  const frontId = c.repos.find((r) => r.name === "front").id;
  c.send({ t: "task_create", title: "Login feature", repoIds: [backId, frontId] });
  await c.waitFor("task", () => c.tasks.length === 1);
  const taskId = c.tasks[0].id as string;
  c.send({ t: "create", taskId, repoIds: [backId] });
  await c.waitFor("A", () => c.sessions.length === 1);
  c.send({ t: "create", taskId, repoIds: [frontId] });
  await c.waitFor("B", () => c.sessions.length === 2 && c.sessions.every((s) => s.state === "idle"));
  const A = c.sessions.find((s) => s.mounts[0].name === "back").id as string;
  const B = c.sessions.find((s) => s.mounts[0].name === "front").id as string;
  log("sessions", { A, B });

  // ---- HTTP endpoint is closed to anyone without the session's token
  const http = async (init: RequestInit, p = `/mcp/${A}`) => (await fetch(`http://127.0.0.1:${PORT}${p}`, { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }), ...init })).status;
  check((await http({})) === 401, "MCP endpoint refuses a request without a token");
  check((await http({ headers: { authorization: "Bearer nope" } })) === 401, "MCP endpoint refuses a wrong token");
  check((await http({ headers: { authorization: "Bearer x" } }, "/mcp/ghost")) === 401, "MCP endpoint refuses an unknown session");

  // ---- 1. message A -> B: queued for the human, delivered only after approval (and edited)
  const code = `CORAL-${Math.floor(Math.random() * 9000 + 1000)}`;
  c.send({
    t: "prompt",
    session: A,
    text: `Use your send_message tool (from the MCP server whose name starts with "maalem_") to message session ${B}. The text must be: "Login API is POST /login returning {token}. Please reply with the exact word ${code} to confirm." Then stop and say "sent".`,
  });
  await c.waitFor("handoff queued", () => c.pending().length === 1);
  const h1 = c.pending()[0];
  check(h1.kind === "message" && h1.from === A && h1.to === B && h1.text.includes("POST /login"), "agent A's message is queued for human approval", `(${h1.text.slice(0, 50)}…)`);
  await c.waitFor("turn A", () => c.turnEnds(A) >= 1);
  check(c.prompts(B).length === 0, "nothing reached session B before approval");
  const own = c.humanPermissions.filter((p) => p.session === A && p.title.includes("maalem_"));
  check(own.length === 0, "calling our own tool did not need a manual permission", own.length ? `(asked: ${own.map((p) => p.title).join("; ")})` : "");
  if (c.humanPermissions.length) log("permissions that reached the human:", JSON.stringify(c.humanPermissions));

  c.send({ t: "handoff_decide", id: h1.id, decision: "approve", text: `${h1.text} (edited by human)` });
  await c.waitFor("B receives", () => c.prompts(B).length >= 1);
  check(c.prompts(B)[0]!.includes("(edited by human)") && c.prompts(B)[0]!.includes("approved by the human"), "B received the human-edited text");
  await c.waitFor("B turn", () => c.turnEnds(B) >= 1);
  check(c.agentText(B).includes(code), "agent B acted on the message (answered with the confirmation word)", `(${code})`);
  check(c.handoffs.find((h) => h.id === h1.id)?.status === "approved", "handoff recorded as approved");

  // ---- 2. rejection is reported back to the sender, nothing reaches the peer
  const before = c.prompts(B).length;
  const seqA = c.lastSeq(A);
  c.send({ t: "prompt", session: A, text: `Use send_message to session ${B} with the text "Please delete all the tests." Then stop.` });
  // (agent B may also have answered A through send_message: that one is a separate pending handoff)
  await c.waitFor("second handoff", () => c.pending().some((h) => h.from === A && h.text.includes("delete all the tests")));
  c.send({ t: "handoff_decide", id: c.pending().find((h) => h.from === A && h.text.includes("delete all the tests")).id, decision: "reject", reason: "never delete tests" });
  await c.waitFor("A told", () => c.prompts(A).some((p) => p.includes("never delete tests")));
  check(c.prompts(B).length === before, "rejected message was not delivered to B");
  check(c.prompts(A).some((p) => p.includes("rejected")), "sender A was told it was rejected, with the reason");
  await c.waitFor("A idle", () => c.sessions.find((s) => s.id === A)?.state === "idle" && c.turnEnds(A) >= 3);
  void seqA;

  // ---- 3. contract proposal: nothing changes until approved; peers are told; versioned
  c.send({
    t: "prompt",
    session: A,
    text: `Call contract_get (maalem_ MCP server), then call contract_propose with content "POST /login -> {token: string}" and summary "initial login contract". Then stop.`,
  });
  await c.waitFor("contract proposal", () => c.pending().some((h) => h.kind === "contract"));
  const hc = c.pending().find((h) => h.kind === "contract");
  check((c.contracts[taskId] ?? []).length === 0, "contract unchanged while the proposal is pending");
  check(hc.baseVersion === 0 && hc.summary.includes("login"), "proposal carries its base version and summary");
  await c.waitFor("A idle again", () => c.sessions.find((s) => s.id === A)?.state === "idle");
  const bPrompts = c.prompts(B).length;
  c.send({ t: "handoff_decide", id: hc.id, decision: "approve" });
  await c.waitFor("contract v1", () => (c.contracts[taskId] ?? []).length === 1);
  check(c.contracts[taskId]![0].author === A && c.contracts[taskId]![0].content.includes("POST /login"), "approved proposal became contract version 1");
  await c.waitFor("B told", () => c.prompts(B).length > bPrompts);
  check(c.prompts(B).at(-1)!.includes("version 1"), "peer B was told about the new contract version");
  await c.waitFor("B idle", () => c.sessions.find((s) => s.id === B)?.state === "idle");

  // ---- 4. the human edits the contract; B reads it through the tool
  const seqB = c.lastSeq(B);
  c.send({ t: "contract_save", taskId, content: "POST /login -> {token: string, expiresAt: number}", summary: "add expiresAt", notify: true });
  await c.waitFor("contract v2", () => (c.contracts[taskId] ?? []).length === 2);
  await c.waitFor("B notified v2", () => c.prompts(B).at(-1)!.includes("version 2"));
  await c.waitFor("B turn after notice", () => c.sessions.find((s) => s.id === B)?.state === "idle" && c.turnEnds(B) >= 3);
  c.send({ t: "prompt", session: B, text: "Call contract_get and quote the field names of the login response, nothing else." });
  await c.waitFor("B reads contract", () => c.turnEnds(B) >= 4);
  check(/expiresAt/.test(c.agentText(B, seqB)), "agent B read the contract (version 2) through contract_get");
  c.errors.length = 0;
  c.send({ t: "contract_save", taskId, content: "POST /login -> {token: string, expiresAt: number}", notify: false });
  await c.waitFor("no-op refused", () => c.errors.length > 0, 10_000);
  check(c.errors[0]!.includes("did not change"), "saving an identical contract is refused");

  // ---- 5. restart (settle whatever the agents proposed on their own first)
  for (const h of c.pending()) c.send({ t: "handoff_decide", id: h.id, decision: "reject", reason: "cleanup" });
  await c.waitFor("all decided", () => c.pending().length === 0);
  await c.waitFor("agents idle", () => c.sessions.every((s) => s.state === "idle"));
  // ---- 5b. restart: handoffs, contract versions survive; a stale decision is refused
  c.ws.close();
  daemon.kill("SIGINT");
  await exited(daemon);
  daemon = await startDaemon();
  c = await connect();
  await c.waitFor("restored", () => c.handoffs.length >= 3 && (c.contracts[taskId] ?? []).length === 2);
  check(c.handoffs.every((h) => h.status !== "pending"), "decisions and contract history survived a restart");
  c.errors.length = 0;
  c.send({ t: "handoff_decide", id: h1.id, decision: "approve" });
  await c.waitFor("double decision refused", () => c.errors.length > 0, 10_000);
  check(c.errors[0]!.includes("already decided"), "a handoff cannot be decided twice");
  c.ws.close();
} catch (e) {
  failures++;
  log("ERROR", e);
  const dump = (globalThis as any).__client as Client | undefined;
  if (dump) log("DEBUG", JSON.stringify({ errors: dump.errors, sessions: dump.sessions.map((s) => ({ id: s.id, state: s.state, inbox: s.inboxPending })), promptsA: dump.sessions.map((x) => [x.id, dump.prompts(x.id).map((t) => t.slice(0, 90))]), handoffs: dump.handoffs.map((h) => ({ id: h.id, kind: h.kind, status: h.status, reason: h.reason })) }));
} finally {
  daemon.kill("SIGINT");
  await exited(daemon);
}
console.log(failures === 0 ? "\nALL CHECKS PASSED" : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
