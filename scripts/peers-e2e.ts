// Two sessions of a workspace, neither on a task, with the real agent (a little quota): A lists its peers and writes to B.
// Without a link the message waits for the human; with a link and the workspace setting it is delivered directly.
// usage: bun scripts/peers-e2e.ts
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import WebSocket from "ws";

const PORT = 4397;
const root = mkdtempSync(path.join(os.tmpdir(), "maalem-peers-"));
const dataDir = path.join(root, "data");
const repo = path.join(root, "repo");
const t0 = Date.now();
const log = (...a: unknown[]) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...a);
let failures = 0;
const check = (ok: boolean, what: string, extra = "") => {
  if (!ok) failures++;
  log(ok ? "PASS" : "FAIL", what, extra);
};
const git = (...a: string[]) => execFileSync("git", ["-C", repo, "-c", "user.email=t@t", "-c", "user.name=t", ...a], { stdio: "ignore" });
execFileSync("git", ["init", "-q", "-b", "main", repo]);
writeFileSync(path.join(repo, "README.md"), "# scratch\n");
git("add", "-A");
git("commit", "-qm", "init");

const daemon: ChildProcess = spawn("bun", ["packages/daemon/src/main.ts"], { env: { ...process.env, PORT: String(PORT), MAALEM_DATA: dataDir, MAALEM_OWNER: "Tester" }, stdio: ["ignore", "pipe", "pipe"] });
daemon.stderr!.on("data", (d) => process.stderr.write(`  [daemon] ${d}`));
await new Promise<void>((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error("daemon did not start")), 20_000);
  daemon.stdout!.on("data", (d) => String(d).includes("maalem daemon") && (clearTimeout(timer), resolve()));
});

const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`, { headers: { authorization: `Bearer ${readFileSync(path.join(dataDir, "owner.token"), "utf8").trim()}` } });
const events: Record<string, { seq: number; kind: string; data: any }[]> = {};
let sessions: any[] = [], workspaces: any[] = [], links: any[] = [], handoffs: any[] = [];
const errors: string[] = [];
ws.on("message", (raw) => {
  const m = JSON.parse(String(raw));
  if (m.t === "sessions") sessions = m.list;
  else if (m.t === "workspaces") workspaces = m.list;
  else if (m.t === "links") links = m.list;
  else if (m.t === "handoffs") handoffs = m.list;
  else if (m.t === "error") (errors.push(m.message), log("daemon error:", m.message));
  else if (m.t === "event") (events[m.session] ??= []).push(m.ev);
  else if (m.t === "events") (events[m.session] ??= []).push(...m.list);
});
const send = (o: unknown) => ws.send(JSON.stringify(o));
const waitFor = async (what: string, pred: () => boolean, ms = 120_000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (pred()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`timeout waiting for: ${what}`);
};
const text = (sid: string, after: number) => (events[sid] ?? []).filter((e) => e.seq > after && e.kind === "update" && e.data.sessionUpdate === "agent_message_chunk").map((e) => e.data.content?.text ?? "").join("");
const last = (sid: string) => events[sid]?.at(-1)?.seq ?? 0;
const turnEnds = (sid: string) => (events[sid] ?? []).filter((e) => e.kind === "turn_end").length;

try {
  await new Promise((r) => ws.once("open", r));
  send({ t: "hello", cursors: {} });
  send({ t: "workspace_create", name: "demo" });
  await waitFor("workspace", () => workspaces.length === 1);
  const w = workspaces[0];
  send({ t: "workspace_add_repo", id: w.id, path: repo });
  await waitFor("repo in workspace", () => workspaces[0].repoIds?.length === 1);
  send({ t: "hello", workspaceId: w.id, cursors: {} });
  send({ t: "create", workspaceId: w.id });
  await waitFor("session B", () => sessions.length === 1);
  send({ t: "create", workspaceId: w.id });
  await waitFor("session A", () => sessions.length === 2);
  const [b, a] = sessions;
  await waitFor("both idle", () => sessions.every((s) => s.state === "idle"));
  check(!a.taskId && !b.taskId, "neither session is on a task");

  log("== phase 1: A lists its peers and writes to B (no link: the human decides)");
  const askA = (text: string) => send({ t: "prompt", session: a.id, text });
  askA(`Call your "peers" tool, then call "send_message" to the session with id ${b.id} with the text PING-7. Then reply with only DONE.`);
  await waitFor("a pending message", () => handoffs.some((h) => h.status === "pending" && h.kind === "message"), 90_000);
  const h1 = handoffs.find((h) => h.status === "pending")!;
  check(h1.from === a.id && h1.to === b.id && !h1.taskId, "the message is from A to B and has no task", JSON.stringify({ taskId: h1.taskId }));
  check(h1.text.includes("PING-7"), "it carries the text");
  check(!(events[b.id] ?? []).some((e) => e.kind === "user_prompt"), "B received nothing before approval");
  send({ t: "handoff_decide", id: h1.id, decision: "approve" });
  await waitFor("B got it", () => (events[b.id] ?? []).some((e) => e.kind === "user_prompt" && /PING-7/.test(e.data.text)), 60_000);
  check(true, "after approval B received the message");
  await waitFor("A done", () => (events[a.id] ?? []).filter((e) => e.kind === "turn_end").length === 1, 90_000);
  await waitFor("B done", () => (events[b.id] ?? []).filter((e) => e.kind === "turn_end").length === 1, 90_000);

  log("== phase 2: linked + workspace setting: delivered directly");
  send({ t: "setting_set", scope: "workspace", workspaceId: w.id, key: "coordination.linkedDirect", value: true });
  send({ t: "link_add", workspaceId: w.id, from: { kind: "maalem", id: a.id }, to: { kind: "maalem", id: b.id }, kind: "related" });
  await waitFor("link", () => links.length === 1);
  const before = handoffs.length;
  askA(`Call your "send_message" tool to the session with id ${b.id} with the text PING-8. Then reply with only DONE.`);
  await waitFor("B got the direct one", () => (events[b.id] ?? []).some((e) => e.kind === "user_prompt" && /PING-8/.test(e.data.text)), 90_000);
  check(true, "B received PING-8 with no approval");
  check(handoffs.length === before, "no proposal was created for it");
  check((events[a.id] ?? []).some((e) => e.kind === "message_sent") && (events[b.id] ?? []).some((e) => e.kind === "message_received"), "both sessions keep a trace of it");
} catch (err) {
  failures++;
  log("FAIL", err instanceof Error ? err.message : err);
} finally {
  ws.close();
  daemon.kill("SIGINT");
  await new Promise((r) => (daemon.exitCode !== null ? r(null) : daemon.once("exit", r)));
  // the agent left transcripts for the scratch worktrees in Claude's folder: they are ours, remove them
  const projects = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude"), "projects");
  const tag = root.replace(/[^A-Za-z0-9]/g, "-");
  for (const d of readdirSync(projects)) if (d.includes(tag) || d.includes(path.basename(root).replace(/[^A-Za-z0-9]/g, "-"))) rmSync(path.join(projects, d), { recursive: true });
  rmSync(root, { recursive: true });
}
log(failures ? `${failures} FAILED` : "all passed");
process.exit(failures ? 1 : 0);
