// A session driven by an agent that is not Claude, declared through acp-custom. No model needed: the agent is a
// scripted ACP server (packages/daemon/fixtures/scripted-agent.ts). It proves the core knows no agent by name:
// agent listing, session, permission prompt, file write through the client, diff, refusal, resume after restart.
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { auditMarkdown, buildPrBody, foldAudit, foldUsage } from "../packages/protocol/src/index.js";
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
  events: Record<string, { seq: number; ts: number; kind: string; data: any }[]> = {};
  sessions: any[] = [];
  comments: Record<string, any[]> = {};
  recipes: any[] = [];
  tasks: any[] = [];
  extensions: any;
  workspaces: any[] = [];
  rules: any[] = [];
  repos: any[] = [];
  diffs: Record<string, string> = {};
  errors: string[] = [];
  autoAnswer: "allow" | "deny" = "allow";
  issued = "";
  checks: any[] = [];
  constructor(token = readFileSync(path.join(dataDir, "owner.token"), "utf8").trim()) {
    this.ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`, { headers: { authorization: `Bearer ${token}` } });
    this.ws.on("message", (raw) => {
      const m = JSON.parse(String(raw));
      if (m.t === "sessions") this.sessions = m.list;
      if (m.t === "comments") this.comments[m.session] = m.list;
      if (m.t === "recipes") this.recipes = m.list;
      if (m.t === "tasks") this.tasks = m.list;
      else if (m.t === "extensions") this.extensions = m;
      else if (m.t === "workspaces") this.workspaces = m.list;
      else if (m.t === "rules") this.rules = m.list;
      else if (m.t === "checks") this.checks = m.list;
      else if (m.t === "user_token") this.issued = m.token;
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
  // it was active when the daemon stopped, so the daemon brings its agent back on its own
  await p.until("resumed idle without being asked", () => p.sessions.find((s: any) => s.id === sid)?.state === "idle", 20_000);
  check(true, "a session that was active comes back by itself after a restart");
  p.send({ t: "prompt", session: sid, text: "again" });
  await p.until("answer after restart", () => p.turnEnds(sid) >= 1 && p.said(sid).endsWith("echo: again"), 20_000);
  check(true, "the restored session answers again");

  // ---- queueing: prompts typed while a turn runs are sent in order, can be cancelled and moved, and survive a restart
  const users = (e: Page) => (e.events[sid] ?? []).filter((x) => x.kind === "user_prompt").map((x) => x.data.text as string);
  const queued = (e: Page) => (e.events[sid] ?? []).filter((x) => x.kind === "prompt_queued" && x.data.text !== "burst B");
  // two prompts sent back to back to an idle session: one starts a turn, the other waits (never two turns at once)
  const t0 = p.turnEnds(sid);
  const u0 = users(p).length;
  p.send({ t: "prompt", session: sid, text: "burst A" });
  p.send({ t: "prompt", session: sid, text: "burst B" });
  await p.until("both burst prompts answered", () => p.turnEnds(sid) === t0 + 2, 20_000);
  const burst = users(p).slice(u0);
  check(burst.join("|") === "burst A|burst B", "two prompts sent back to back run one after the other", burst.join("|"));
  check(p.turnEnds(sid) === t0 + 2, "no extra or overlapping turn");
  const turnsBefore = p.turnEnds(sid);
  p.send({ t: "prompt", session: sid, text: "slow 1500 first" });
  await p.until("busy", () => p.sessions.find((x: any) => x.id === sid)?.state === "working");
  p.send({ t: "prompt", session: sid, text: "second" });
  p.send({ t: "prompt", session: sid, text: "third" });
  p.send({ t: "prompt", session: sid, text: "fourth" });
  await p.until("queued", () => queued(p).length === 3);
  check(p.sessions.find((x: any) => x.id === sid).queued === 3, "the session summary counts the queued prompts");
  const idOf = (text: string) => queued(p).find((x) => x.data.text === text)!.data.id as string;
  p.send({ t: "prompt_cancel", session: sid, id: idOf("third") });
  p.send({ t: "prompt_move", session: sid, id: idOf("fourth"), to: 0 });
  await p.until("reordered", () => (p.events[sid] ?? []).some((x) => x.kind === "prompt_queue_moved"));
  await p.until("all sent", () => p.turnEnds(sid) === turnsBefore + 3, 30_000);
  const sent = users(p).slice(-3);
  check(sent.join("|") === "slow 1500 first|fourth|second", "queued prompts ran in order after a cancel and a move", sent.join("|"));
  check(p.sessions.find((x: any) => x.id === sid).queued === 0, "the queue is empty afterwards");

  // restart while a turn runs with prompts waiting: they are still queued, and run once the session is resumed
  p.send({ t: "prompt", session: sid, text: "slow 5000 long" });
  await p.until("busy again", () => p.sessions.find((x: any) => x.id === sid)?.state === "working");
  p.send({ t: "prompt", session: sid, text: "after restart A" });
  p.send({ t: "prompt", session: sid, text: "after restart B" });
  await p.until("queued before restart", () => p.sessions.find((x: any) => x.id === sid)?.queued === 2);
  p.ws.close();
  await stop(daemon);
  // punch holes in the stored log (as old failures did): new events must still be stored and shown
  const { Database } = await import("bun:sqlite");
  const raw = new Database(path.join(dataDir, "maalem.db"));
  const before = (raw.query("SELECT count(*) AS n FROM events WHERE session_id = ?").get(sid) as { n: number }).n;
  raw.query("DELETE FROM events WHERE session_id = ? AND seq BETWEEN 3 AND 6").run(sid);
  raw.close();
  daemon = await startDaemon();
  p = new Page();
  await p.opened();
  p.send({ t: "hello", workspaceId: ws.id, cursors: {} });
  // the session was active, so the daemon resumes it by itself and the queue starts draining at once
  await p.until("restored", () => p.sessions.some((x: any) => x.id === sid));
  check(true, "the queue survives a daemon restart (it drains by itself once the session is back)");
  await p.until("queue drained", () => p.sessions.find((x: any) => x.id === sid)?.queued === 0 && p.sessions.find((x: any) => x.id === sid)?.state === "idle", 30_000);
  const tail = users(p).slice(-2);
  check(tail.join("|") === "after restart A|after restart B", "after the restart, queued prompts ran in order", tail.join("|"));
  {
    const seqs = (p.events[sid] ?? []).map((x) => x.seq);
    const raw2 = new Database(path.join(dataDir, "maalem.db"));
    const stored = (raw2.query("SELECT count(*) AS n FROM events WHERE session_id = ?").get(sid) as { n: number }).n;
    raw2.close();
    check(before > 0 && new Set(seqs).size === seqs.length && stored >= seqs.length - 0, "a log with holes still takes new events: no duplicate seq, all stored", `${stored} stored, ${seqs.length} shown`);
  }

  // ---- approval rules: a workspace rule answers the agent's permission request, a deny rule refuses, removing it asks again
  const kinds = (e: Page, k: string) => (e.events[sid] ?? []).filter((x) => x.kind === k);
  const permsBefore = kinds(p, "permission").length;
  p.send({ t: "rule_add", workspaceId: ws.id, tool: "edit", scope: "worktree", action: "allow", note: "e2e" });
  await p.until("rule stored", () => p.rules.length === 1);
  check(p.rules[0].action === "allow" && !!p.rules[0].createdBy, "an admin can add a rule and the page receives it");
  const turns = p.turnEnds(sid);
  p.send({ t: "prompt", session: sid, text: "write rules/ok.txt allowed by rule" });
  await p.until("rule turn", () => p.turnEnds(sid) === turns + 1);
  check(kinds(p, "permission").length === permsBefore && kinds(p, "auto_approved").some((x) => x.data.rule?.action === "allow"), "an allow rule answers without bothering the human, and the event names the rule");
  p.send({ t: "diff", session: sid });
  await p.until("rule diff", () => !!p.diffs[sid]?.includes("rules/ok.txt"));
  check(true, "the allowed write happened");

  p.send({ t: "rule_add", workspaceId: ws.id, tool: "edit", scope: "any", action: "deny" });
  await p.until("deny stored", () => p.rules.length === 2);
  p.send({ t: "prompt", session: sid, text: "write rules/no.txt denied by rule" });
  await p.until("deny turn", () => p.turnEnds(sid) === turns + 2);
  p.send({ t: "diff", session: sid });
  await wait(600);
  check(kinds(p, "auto_denied").length === 1 && !p.diffs[sid]!.includes("rules/no.txt"), "a deny rule beats the allow rule and nothing is written");

  for (const r of [...p.rules]) p.send({ t: "rule_delete", id: r.id });
  await p.until("rules removed", () => p.rules.length === 0);
  p.send({ t: "prompt", session: sid, text: "write rules/ask.txt asked again" });
  await p.until("asked again", () => kinds(p, "permission").length === permsBefore + 1);
  check(true, "without rules the human is asked again");
  await p.until("ask turn done", () => p.turnEnds(sid) === turns + 3);

  // ---- checks: defined by an admin, run in the worktree, gate the merge, overridable by an admin with a reason
  p.send({ t: "check_add", workspaceId: ws.id, name: "has-notes", command: "test -f notes/a.txt" });
  p.send({ t: "check_add", workspaceId: ws.id, name: "always-fails", command: "echo broken >&2; exit 1" });
  await p.until("checks stored", () => p.checks.length === 2);
  p.send({ t: "setting_set", scope: "workspace", workspaceId: ws.id, key: "checks.requireForMerge", value: true });
  p.send({ t: "check_run", session: sid });
  await p.until("checks done", () => kinds(p, "check_finished").length === 2, 30_000);
  const fin = kinds(p, "check_finished");
  const startedOf = (id: string) => kinds(p, "check_started").find((x) => x.data.runId === id)!.data.name;
  const byName = Object.fromEntries(fin.map((f) => [startedOf(f.data.runId), f.data]));
  check(byName["has-notes"].status === "passed" && byName["always-fails"].status === "failed" && byName["always-fails"].output.includes("broken"), "checks ran in the worktree: one passed, one failed with its output");

  p.send({ t: "delivery_commit", session: sid, mount: "app", message: "work of the scripted agent" });
  await wait(800);
  p.errors.length = 0;
  p.send({ t: "delivery_merge", session: sid, mount: "app", message: "merge it" });
  await p.until("merge refused", () => p.errors.length > 0);
  check(/checks are not green/.test(p.errors[0]!) && /always-fails/.test(p.errors[0]!), "the merge is refused while a check fails, and the message says which", p.errors[0]);

  // a member cannot override
  p.send({ t: "user_create", name: "Member", role: "member" });
  await p.until("member token", () => p.issued !== "");
  const member = new Page(p.issued);
  await member.opened();
  member.send({ t: "hello", workspaceId: ws.id, cursors: {} });
  await wait(500);
  member.send({ t: "delivery_merge", session: sid, mount: "app", message: "x", override: "I really want to" });
  await member.until("member refused", () => member.errors.length > 0);
  check(/admin/.test(member.errors[0]!), "a member cannot override the checks", member.errors[0]);
  member.ws.close();

  p.errors.length = 0;
  p.send({ t: "delivery_merge", session: sid, mount: "app", message: "merge it", override: "known failing check, reviewed by hand" });
  await p.until("override logged", () => kinds(p, "check_override").length === 1, 15_000);
  const ov = kinds(p, "check_override")[0]!.data;
  check(ov.reason === "known failing check, reviewed by hand" && ov.by && /always-fails/.test(ov.detail), "an admin can override with a reason, and the log records who, why and what was red", JSON.stringify(ov));
  await wait(1500);
  check(p.errors.length === 0 && git("log", "--oneline", "-3").includes("merge it"), "the merge went through after the override", p.errors[0] ?? "");

  // ---- audit: every human action is in the session's log with its author, and the timeline reads it back
  p.send({ t: "comment_add", session: sid, path: "notes/a.txt", side: "new", line: 1, lineText: "x", text: "Please explain this file" });
  await p.until("comment event", () => kinds(p, "review_comment").length === 1);
  const resolved = kinds(p, "permission_resolved").filter((x) => x.data.optionId);
  check(resolved.length > 0 && resolved.every((x) => typeof x.data.by === "string"), "approvals given by a person carry their author");
  const entries = foldAudit(p.events[sid] ?? [], () => "Tester");
  const codes = entries.map((x) => x.code);
  const has = (code: string) => codes.includes(code);
  check(has("prompt.sent") && has("approval.allowed") && has("approval.ruleAllowed") && entries.some((x) => x.code === "review.commented" && x.params.where === "notes/a.txt:1" && x.params.name === "Tester") && has("delivery.commit") && has("check.override") && has("delivery.merge"), "the audit timeline tells who prompted, approved, commented, committed, overrode and merged", codes.join(" | "));
  const md = auditMarkdown("e2e", [{ title: "s", entries }], { text: (x) => `${x.code} ${String(x.params.name ?? "")}`, labels: { heading: (t) => t, generated: (w) => w, none: "none" } });
  const body = buildPrBody({ title: "e2e", sessions: [{ title: "s", events: p.events[sid] ?? [] }] }, () => "Tester", (k, params) => `${k}${params ? JSON.stringify(params) : ""}`);
  check(md.includes("delivery.merge Tester") && body.includes("known failing check, reviewed by hand") && body.includes("overrideBy") && body.includes("❌ always-fails"), "the Markdown export and the generated pull request body reflect the log", body.slice(0, 400));

  // ---- race: one prompt, two sessions, keep one
  const nSessions = p.sessions.length;
  p.send({ t: "create", workspaceId: ws.id, prompt: "echo for the race", racers: [{ agent: "scripted" }, { agent: "scripted" }] });
  await p.until("two racers", () => p.sessions.length === nSessions + 2);
  const racers = p.sessions.filter((x: any) => x.raceId);
  check(racers.length === 2 && racers[0].raceId === racers[1].raceId && racers[0].id !== racers[1].id && racers[0].cwd !== racers[1].cwd, "a race starts two sessions with their own worktree and a shared race id");
  await p.until("both racers answered", () => racers.every((r: any) => (p.events[r.id] ?? []).some((e: any) => e.kind === "turn_end")));
  check(racers.every((r: any) => (p.events[r.id] ?? []).some((e: any) => e.kind === "user_prompt" && e.data.text === "echo for the race")), "both racers received the same prompt");
  p.errors.length = 0;
  p.send({ t: "create", workspaceId: ws.id, racers: [{ agent: "scripted" }, { agent: "scripted" }] });
  await p.until("race without prompt refused", () => p.errors.length > 0);
  check(p.sessions.length === nSessions + 2, "a race without a prompt is refused and starts nothing", p.errors[0] ?? "");
  const [keep, drop] = racers as any[];
  p.send({ t: "race_keep", session: keep.id });
  await p.until("race decided", () => p.sessions.length === nSessions + 1);
  check(!p.sessions.some((x: any) => x.id === drop.id) && p.sessions.find((x: any) => x.id === keep.id)?.raceId === undefined && gone(drop.cwd), "keeping one removes the other and its worktree", JSON.stringify({ dropGone: !p.sessions.some((x: any) => x.id === drop.id), race: p.sessions.find((x: any) => x.id === keep.id)?.raceId, dir: gone(drop.cwd) }));
  check(foldAudit(p.events[keep.id] ?? [], () => "Tester").some((x) => x.code.startsWith("race.kept")), "the audit says who kept which session");
  p.errors.length = 0;
  p.send({ t: "race_keep", session: keep.id });
  await p.until("keep twice refused", () => p.errors.length > 0);
  check(true, "keeping a session that is not in a race is refused", p.errors[0]);

  // ---- reviewer agent: another session reads the diff and proposes comments; only a human decision makes them real
  const knownIds = new Set(p.sessions.map((x: any) => x.id));
  const nBefore = knownIds.size;
  p.send({ t: "create", workspaceId: ws.id, agent: "scripted", prompt: "write rv/z.txt review me please" });
  await p.until("author session", () => p.sessions.length === nBefore + 1);
  const author = p.sessions.find((x: any) => !knownIds.has(x.id)).id;
  await p.until("author wrote", () => p.turnEnds(author) === 1);
  p.errors.length = 0;
  await p.until("author idle", () => p.sessions.find((x: any) => x.id === author)?.state === "idle");
  p.send({ t: "review_start", session: author, agent: "scripted" });
  await p.until("reviewer session", () => p.sessions.some((x: any) => x.reviewOf === author) || (p.errors.length > 0 && (console.log("review_start error:", p.errors[0]), true)));
  const reviewer = p.sessions.find((x: any) => x.reviewOf === author).id;
  await p.until("reviewer done", () => p.turnEnds(reviewer) === 1);
  await p.until("comments", () => (p.comments?.[author] ?? []).length > 0);
  const proposed = p.comments[author] as any[];
  check(proposed.length === 1 && proposed[0].status === "proposed" && proposed[0].author === `agent:${reviewer}` && proposed[0].path === "rv/z.txt" && proposed[0].lineText === "review me please", "the reviewer's comment is stored as proposed, authored by the agent, anchored on the diff", JSON.stringify(proposed));
  check(p.said(reviewer).includes("ok: Recorded") && p.said(reviewer).includes("error: ") && p.said(reviewer).includes("not a file of the diff"), "a comment outside the diff is refused to the reviewer", p.said(reviewer));
  check(!!p.sessions.find((x: any) => x.id === reviewer)?.reviewOf, "the reviewer is a session of its own, marked as a reviewer");
  p.errors.length = 0;
  p.send({ t: "review_send", session: author, general: "" });
  await p.until("nothing to send", () => p.errors.length > 0);
  check(/no open review comment/.test(p.errors[0]), "a proposed comment is not sent to the author before a human accepts it", p.errors[0]);
  p.send({ t: "comment_status", session: author, id: proposed[0].id, status: "open" });
  await p.until("accepted", () => p.comments[author][0].status === "open");
  p.send({ t: "review_send", session: author, general: "" });
  await p.until("author got the review", () => p.turnEnds(author) === 2);
  check((p.events[author] ?? []).some((e: any) => e.kind === "user_prompt" && String(e.data.text).includes("Please add a test for this line.")), "once accepted, the comment reaches the author agent through the normal review");
  const story = foldAudit(p.events[author] ?? [], () => "Tester");
  check(story.some((x) => x.code === "review.requestedAgent") && story.some((x) => x.code === "review.proposed" && x.actor.kind === "agent" && String(x.params.where).startsWith("rv/z.txt")), "the audit shows who asked for the review and that the comment came from an agent", story.map((x) => x.code).join(" | "));

  // ---- recipes: a named starting point creates a configured session (agent, prompt, task) in one message
  p.send({ t: "recipe_add", workspaceId: ws.id, name: "Write a note", description: "demo", agent: "scripted", prompt: "write rc/{{input}}.txt made from a recipe", taskTitle: "Note {{input}}" });
  await p.until("recipe stored", () => p.recipes.length === 1);
  const recipe = p.recipes[0];
  check(recipe.agent === "scripted" && recipe.workspaceId === ws.id, "an admin can write a recipe for the workspace");
  p.errors.length = 0;
  p.send({ t: "recipe_add", workspaceId: ws.id, name: "write a NOTE", prompt: "x" });
  await p.until("duplicate refused", () => p.errors.length > 0);
  check(/already exists/.test(p.errors[0]), "two recipes cannot share a name in a workspace", p.errors[0]);
  p.errors.length = 0;
  p.send({ t: "create", workspaceId: ws.id, recipeId: recipe.id });
  await p.until("input required", () => p.errors.length > 0);
  check(/needs an input/.test(p.errors[0]), "a recipe with a placeholder refuses to start without input", p.errors[0]);
  p.errors.length = 0;
  p.send({ t: "create", workspaceId: ws.id, recipeId: "nope" });
  await p.until("unknown recipe refused", () => p.errors.length > 0);
  check(/unknown recipe/.test(p.errors[0]), "an unknown recipe is refused", p.errors[0]);
  const nTasks = p.tasks.length;
  const nSess = p.sessions.length;
  p.send({ t: "create", workspaceId: ws.id, recipeId: recipe.id, input: "alpha" });
  await p.until("recipe session", () => p.sessions.length === nSess + 1);
  const fromRecipe = p.sessions.find((x: any) => x.title.includes("rc/alpha.txt")) ?? p.sessions.at(-1);
  await p.until("recipe turn", () => p.turnEnds(fromRecipe.id) === 1);
  const task = p.tasks.find((t: any) => t.title === "Note alpha");
  check(fromRecipe.agent === "scripted" && p.tasks.length === nTasks + 1 && !!task && fromRecipe.taskId === task.id, "a recipe starts the session with its agent and opens its task, attached to it", JSON.stringify(fromRecipe));
  check((p.events[fromRecipe.id] ?? []).some((e: any) => e.kind === "user_prompt" && e.data.text === "write rc/alpha.txt made from a recipe") && p.said(fromRecipe.id).includes("Wrote rc/alpha.txt"), "the recipe's prompt, with the input in place, ran");
  p.send({ t: "recipe_delete", id: recipe.id });
  await p.until("recipe deleted", () => p.recipes.length === 0);
  check(p.sessions.some((x: any) => x.id === fromRecipe.id), "deleting a recipe leaves the sessions it started");

  // ---- budgets: cost reported by the agent is counted; the session warns, then stops when its budget is used up
  const nB = p.sessions.length;
  p.send({ t: "setting_set", scope: "workspace", workspaceId: ws.id, key: "budget.session.cost", value: 1 });
  p.send({ t: "create", workspaceId: ws.id, agent: "scripted", prompt: "turn one" });
  await p.until("budget session", () => p.sessions.length === nB + 1);
  const bs = p.sessions.find((x: any) => x.title === "turn one").id;
  await p.until("turn 1", () => p.turnEnds(bs) === 1 && p.sessions.find((x: any) => x.id === bs)?.state === "idle");
  p.send({ t: "prompt", session: bs, text: "turn two" });
  await p.until("turn 2", () => p.turnEnds(bs) === 2 && p.sessions.find((x: any) => x.id === bs)?.state === "idle");
  const ev = (k: string) => (p.events[bs] ?? []).filter((e: any) => e.kind === k);
  check(ev("budget_warning").length === 1 && ev("budget_reached").length === 0, "at 80 % of its budget the session warns once, and keeps going", `${ev("budget_warning").length}/${ev("budget_reached").length}`);
  p.send({ t: "prompt", session: bs, text: "turn three" });
  await p.until("turn 3", () => p.turnEnds(bs) === 3 && p.sessions.find((x: any) => x.id === bs)?.state === "idle");
  check(ev("budget_reached").length === 1, "at its budget the session says so once");
  p.errors.length = 0;
  p.send({ t: "prompt", session: bs, text: "turn four" });
  await p.until("refused", () => p.errors.length > 0);
  check(/Budget reached/.test(p.errors[0]) && p.turnEnds(bs) === 3, "over budget, a new prompt is refused with a clear message", p.errors[0]);
  p.send({ t: "setting_set", scope: "workspace", workspaceId: ws.id, key: "budget.session.cost", value: 5 });
  await new Promise((r) => setTimeout(r, 300));
  p.send({ t: "prompt", session: bs, text: "turn four" });
  await p.until("turn 4 after raising", () => p.turnEnds(bs) === 4);
  check(true, "an admin raising the budget lets the session go on");
  p.send({ t: "setting_set", scope: "workspace", workspaceId: ws.id, key: "budget.session.cost", value: 1 });
  p.send({ t: "setting_set", scope: "workspace", workspaceId: ws.id, key: "budget.mode", value: "warn" });
  await new Promise((r) => setTimeout(r, 300));
  await p.until("idle again", () => p.sessions.find((x: any) => x.id === bs)?.state === "idle");
  p.send({ t: "prompt", session: bs, text: "turn five" });
  await p.until("turn 5 in warn mode", () => p.turnEnds(bs) === 5);
  check(true, "in « warn » mode nothing is blocked even over budget");
  const usage = foldUsage(p.events[bs] ?? []);
  check(Math.abs(usage.cost - 2.0) < 1e-9 && usage.tokens.total === 75 && usage.entries.length === 5, "the usage folded from the log adds up (5 turns × 0.40 and 15 tokens)", JSON.stringify([usage.cost, usage.tokens.total]));
  check(foldAudit(p.events[bs] ?? [], () => "Tester").some((x) => x.code.startsWith("budget.reached") && x.params.scope === "session"), "the audit timeline mentions the budget");
  p.send({ t: "setting_set", scope: "workspace", workspaceId: ws.id, key: "budget.session.cost", value: null });
  p.send({ t: "setting_set", scope: "workspace", workspaceId: ws.id, key: "budget.mode", value: null });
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
function gone(f: string): boolean {
  return !existsSync(f);
}
console.log(failed ? `\n${failed} CHECK(S) FAILED` : "\nALL CHECKS PASSED");
process.exit(failed ? 1 : 0);
