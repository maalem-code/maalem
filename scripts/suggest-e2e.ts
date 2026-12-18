// Prompt suggestions and renaming, with the real agent (a little quota): after a turn the agent predicts the next
// prompt (a `prompt_suggestions_update`), and a session can be renamed.
// usage: bun scripts/suggest-e2e.ts
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import WebSocket from "ws";

const PORT = 4396;
const root = mkdtempSync(path.join(os.tmpdir(), "maalem-suggest-"));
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
let external: any[] = [];
let sessions: any[] = [], workspaces: any[] = [], links: any[] = [], handoffs: any[] = [];
const errors: string[] = [];
ws.on("message", (raw) => {
  const m = JSON.parse(String(raw));
  if (m.t === "sessions") sessions = m.list;
  else if (m.t === "workspaces") workspaces = m.list;
  else if (m.t === "links") links = m.list;
  else if (m.t === "history") external = m.sessions;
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
  await waitFor("session", () => sessions.length === 1 && sessions[0].state === "idle");
  const id = sessions[0].id;
  send({ t: "prompt", session: id, text: "Reply with one short sentence about git worktrees." });
  await waitFor("turn 1", () => (events[id] ?? []).filter((e) => e.kind === "turn_end").length === 1, 90_000);
  send({ t: "prompt", session: id, text: "Read README.md and tell me in one sentence what this project is." });
  await waitFor("turn 2", () => (events[id] ?? []).filter((e) => e.kind === "turn_end").length === 2, 90_000);
  await waitFor("a prediction", () => (events[id] ?? []).some((e) => e.kind === "update" && e.data.sessionUpdate === "prompt_suggestions_update" && (e.data.suggestions ?? []).length > 0), 60_000);
  const e = (events[id] ?? []).find((x) => x.kind === "update" && x.data.sessionUpdate === "prompt_suggestions_update" && (x.data.suggestions ?? []).length > 0)!;
  check(e.data.suggestions[0].prompt?.[0]?.text?.length > 0, "the agent predicted the next prompt", JSON.stringify(e.data));

  // the title is the agent's own, the one Claude Code itself lists for this session
  const agentTitle = (events[id] ?? []).filter((x) => x.kind === "update" && x.data.sessionUpdate === "session_info_update" && x.data.title).at(-1)?.data.title;
  check(!!agentTitle && sessions[0].title === agentTitle, "the session carries the agent's title, not the first prompt", `${sessions[0].title}`);
  send({ t: "history_list", agent: "claude-code" });
  await waitFor("history", () => external.length > 0, 30_000);
  const mine = external.find((x) => x.maalemSession === id);
  check(!!mine && mine.title === agentTitle, "Claude Code's own session list shows the same title", `${mine?.title}`);

  send({ t: "session_rename", session: id, title: "Renamed by the test" });
  await waitFor("renamed", () => sessions[0].title === "Renamed by the test");
  check(true, "the session was renamed");
  check((events[id] ?? []).some((x) => x.kind === "renamed"), "the rename is an event");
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
