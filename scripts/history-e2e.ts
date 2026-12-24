// Adopting a session Claude Code kept outside Maalem, with the real agent (uses a little of the account's quota):
// session A learns a word, the history lists it, session B adopts it in another worktree and still knows the word,
// then a link to it passes its gist on. Last, a session run by Claude Code itself is recovered, its original deleted, gone on with here together with
// its uncommitted work, and given back to Claude Code (skipped without the `claude` command). Everything runs in a scratch data folder and a throwaway repository.
// usage: bun scripts/history-e2e.ts
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Wire, need } from "./lib/wire.js";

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

const wire = new Wire({ port: PORT, token: readFileSync(path.join(dataDir, "owner.token"), "utf8").trim() });
const ws = wire.ws;
const events = wire.events;
let sessions = wire.sessions, workspaces = wire.workspaces, links = wire.links;
let history = wire.history;
const errors: string[] = [];
wire.onMessage = (m) => {
  sessions = wire.sessions; workspaces = wire.workspaces; links = wire.links; history = wire.history;
  if (m.t === "error") (errors.push(m.message), log("daemon error:", m.message));
};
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
  const hist = need(history, "the history message");
  check(!hist.error, "history has no error", hist.error ?? "");
  const found = hist.sessions.find((s) => s.cwd.endsWith(path.basename(a.cwd)));
  check(!!found, "session A is in Claude's history", `(${hist.sessions.length} sessions listed)`);
  check(found?.maalemSession === a.id, "it is flagged as already in Maalem");
  check(found?.inMaalem === true, "its folder is recognised as a Maalem worktree");
  check(typeof found?.title === "string" && found.title.length > 0, "it has a title", found?.title ?? "");
  const external = need(found, "session A in the history").id;

  log("== phase 3: session B adopts it in another worktree and still knows the word");
  send({ t: "create", workspaceId: w.id, adopt: external });
  await waitFor("session B", () => sessions.length === 2);
  const b = need(sessions.find((s) => s.id !== a.id));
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

  log("== phase 5: a session run outside is recovered, outlives its original, is gone on with here, then given back");
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k === "CLAUDE_CONFIG_DIR" || !k.startsWith("CLAUDE")));
  const claude = (...args: string[]) => execFileSync("claude", ["-p", "--model", "haiku", ...args], { cwd: repo, env, encoding: "utf8", timeout: 120_000 }).trim();
  const installed = (() => { try { execFileSync("claude", ["--version"], { env, stdio: "ignore" }); return true; } catch { return false; } })();
  if (!installed) log("SKIP", "the claude command is not installed");
  else {
    const said = JSON.parse(claude("--output-format", "json", "Remember this codeword for later: MANGO-77. Reply with just OK.")) as { session_id: string };
    const id = said.session_id;
    writeFileSync(path.join(repo, "draft.md"), "not committed\n");
    const done: Record<string, { failed: { id: string; error: string }[]; error?: string }> = {};
    let kept: { id: string; title: string; maalemSession?: string }[] = [];
    const before = wire.onMessage;
    wire.onMessage = (m) => { before?.(m); if (m.t === "history_done") done[m.ref] = m; if (m.t === "kept") kept = m.list; };
    send({ t: "history_keep", ref: "keep", agent: "claude-code", items: [{ id, workspaceId: w.id }] });
    await waitFor("the copy", () => !!done.keep, 30_000);
    check(!done.keep!.failed.length && kept.some((k) => k.id === id), "it is recovered", JSON.stringify(done.keep!.failed));
    check(sessions.length === 2, "nothing was started for it");
    const projects = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude"), "projects");
    const original = need(readdirSync(projects).filter((d) => d.includes(path.basename(root).replace(/[^A-Za-z0-9]/g, "-"))).map((d) => path.join(projects, d, `${id}.jsonl`)).find((p) => existsSync(p)), "the original transcript");
    rmSync(original); // ours: the scratch repository's
    send({ t: "create", workspaceId: w.id, repoIds: [workspaces[0].repoIds[0]], agent: "claude-code", adopt: id, carry: true });
    await waitFor("session C", () => sessions.length === 3);
    const c = need(sessions.find((x) => x.id !== a.id && x.id !== b.id));
    await waitFor("C idle", () => sessions.find((x) => x.id === c.id)?.state === "idle");
    check(existsSync(path.join(c.cwd, "draft.md")), "its uncommitted file came along");
    check(existsSync(path.join(repo, "draft.md")), "and is still where it was");
    check(!(events[c.id] ?? []).some((e) => e.kind === "context_lost"), "the agent took the conversation up from the copy");
    const from = last(c.id);
    send({ t: "prompt", session: c.id, text: "What was the codeword I asked you to remember? Answer with just the word." });
    await waitFor("C turn_end", () => turnEnds(c.id) === 1);
    check(/MANGO-77/i.test(text(c.id, from)), "C knows the codeword", JSON.stringify(text(c.id, from)));
    send({ t: "history_restore", ref: "back", agent: "claude-code", id });
    await waitFor("the restoration", () => !!done.back, 30_000);
    check(!done.back!.error && existsSync(original), "it is back in Claude Code's own history", done.back!.error ?? "");
    const again = claude("--resume", id, "What was the codeword I asked you to remember? Answer with just the word.");
    check(/MANGO-77/i.test(again), "and Claude Code goes on with it", JSON.stringify(again));
  }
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
