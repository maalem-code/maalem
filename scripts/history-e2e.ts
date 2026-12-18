// Adopting a session Claude Code kept outside Maalem, with the real agent (uses a little of the account's quota):
// session A learns a word, the history lists it, session B adopts it in another worktree and still knows the word,
// then a link to it passes its gist on. Everything runs in a scratch data folder and a throwaway repository.
// usage: bun scripts/history-e2e.ts
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import WebSocket from "ws";

const PORT = 4398;
const root = mkdtempSync(path.join(os.tmpdir(), "maalem-history-"));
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
let sessions: any[] = [], workspaces: any[] = [], links: any[] = [], history: any;
const errors: string[] = [];
ws.on("message", (raw) => {
  const m = JSON.parse(String(raw));
  if (m.t === "sessions") sessions = m.list;
  else if (m.t === "workspaces") workspaces = m.list;
  else if (m.t === "links") links = m.list;
  else if (m.t === "history") history = m;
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

  log("== phase 1: session A learns a word");
  send({ t: "create", workspaceId: w.id, prompt: "Remember this codeword for later: PINEAPPLE-42. Reply with just OK." });
  await waitFor("session A", () => sessions.length === 1);
  const a = sessions[0];
  await waitFor("A turn_end", () => turnEnds(a.id) === 1);

  log("== phase 2: the history lists it (with Maalem's flags)");
  send({ t: "history_list", agent: "claude-code" });
  await waitFor("history", () => !!history);
  check(!history.error, "history has no error", history.error ?? "");
  const found = history.sessions.find((s: any) => s.cwd.endsWith(path.basename(a.cwd)));
  check(!!found, "session A is in Claude's history", `(${history.sessions.length} sessions listed)`);
  check(found?.maalemSession === a.id, "it is flagged as already in Maalem");
  check(found?.inMaalem === true, "its folder is recognised as a Maalem worktree");
  check(typeof found?.title === "string" && found.title.length > 0, "it has a title", found?.title ?? "");
  const external = found.id as string;

  log("== phase 3: session B adopts it in another worktree and still knows the word");
  send({ t: "create", workspaceId: w.id, adopt: external });
  await waitFor("session B", () => sessions.length === 2);
  const b = sessions.find((s) => s.id !== a.id);
  await waitFor("B idle", () => sessions.find((s) => s.id === b.id)?.state === "idle");
  check((events[b.id] ?? []).some((e) => e.kind === "adopted" && e.data.externalId === external), "B records that it adopted the session");
  check(!(events[b.id] ?? []).some((e) => e.kind === "context_lost"), "the agent restored the context (no context_lost)");
  const mark = last(b.id);
  send({ t: "prompt", session: b.id, text: "What was the codeword I asked you to remember? Answer with just the word." });
  await waitFor("B turn_end", () => turnEnds(b.id) === 1);
  check(/PINEAPPLE-42/i.test(text(b.id, mark)), "B knows the codeword from A's conversation", JSON.stringify(text(b.id, mark)));
  check(b.cwd !== a.cwd, "B runs in its own worktree");

  log("== phase 4: links, and the gist passed on");
  send({ t: "link_add", workspaceId: w.id, from: { kind: "maalem", id: b.id }, to: { kind: "maalem", id: a.id }, kind: "continues" });
  await waitFor("link", () => links.length === 1);
  send({ t: "link_add", workspaceId: w.id, from: { kind: "maalem", id: b.id }, to: { kind: "maalem", id: a.id }, kind: "continues" });
  await waitFor("duplicate refused", () => errors.some((e) => /already exists/.test(e)), 5_000);
  send({ t: "link_add", workspaceId: w.id, from: { kind: "external", agent: "claude-code", id: "x" }, to: { kind: "external", agent: "claude-code", id: "y" }, kind: "related" });
  await waitFor("external-only refused", () => errors.some((e) => /at least one end/.test(e)), 5_000);
  const turnsB = turnEnds(b.id);
  const mark2 = last(b.id);
  send({ t: "link_context", id: links[0].id, session: b.id });
  await waitFor("context prompt sent", () => (events[b.id] ?? []).some((e) => e.seq > mark2 && e.kind === "user_prompt" && /<linked-session>[\s\S]*PINEAPPLE-42/.test(e.data.text)), 20_000);
  check(true, "the linked session's gist reached B as a quoted prompt");
  await waitFor("B answers the context", () => turnEnds(b.id) > turnsB);
  send({ t: "link_delete", id: links[0].id });
  await waitFor("link removed", () => links.length === 0, 5_000);
  check(true, "a link can be removed");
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
