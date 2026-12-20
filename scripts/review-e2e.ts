// Persistent review: comments are stored by the daemon, survive a restart, are shared by every client,
// become "sent" only when the agent accepts the review prompt, and the agent acts on them.
// usage: bun scripts/review-e2e.ts <git-repo-path>
import { type ChildProcess, spawn } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import WebSocket from "ws";

const repo = process.argv[2];
if (!repo) throw new Error("usage: review-e2e.ts <git-repo-path>");
const PORT = 4398;
const dataDir = mkdtempSync(path.join(os.tmpdir(), "maalem-review-"));
const t0 = Date.now();
const log = (...a: unknown[]) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...a);
let failures = 0;
const check = (ok: boolean, what: string, extra = "") => {
  if (!ok) failures++;
  log(ok ? "PASS" : "FAIL", what, extra);
};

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
  comments: Record<string, any[]> = {};
  errors: string[] = [];
  diffs: Record<string, string> = {};
  ws: WebSocket;
  constructor() {
    this.ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`, { headers: { authorization: `Bearer ${readFileSync(path.join(dataDir, "owner.token"), "utf8").trim()}` } });
    this.ws.on("message", (raw) => {
      const m = JSON.parse(String(raw));
      if (m.t === "sessions") this.sessions = m.list;
      else if (m.t === "comments") this.comments[m.session] = m.list;
      else if (m.t === "diff") this.diffs[m.session] = m.parts.map((p: any) => p.diff).join("");
      else if (m.t === "error") this.errors.push(m.message);
      else if (m.t === "event") {
        (this.events[m.session] ??= []).push(m.ev);
        if (m.ev.kind === "permission") {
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
  turnEnds = (sid: string) => (this.events[sid] ?? []).filter((e) => e.kind === "turn_end").length;
}
async function connect(): Promise<Client> {
  const c = new Client();
  await c.ready();
  c.send({ t: "hello", cursors: {} });
  return c;
}

let daemon = await startDaemon();
try {
  // ---- 1. a session with some code to review
  let a = await connect();
  a.send({ t: "create", prompt: "Create a file note.txt containing exactly one line: hello. Do nothing else." });
  await a.waitFor("session", () => a.sessions.length === 1);
  const sid = a.sessions[0].id as string;
  await a.waitFor("first turn", () => a.turnEnds(sid) >= 1);
  a.send({ t: "diff", session: sid });
  await a.waitFor("diff", () => (a.diffs[sid] ?? "").includes("note.txt"));
  log("agent created note.txt");

  // ---- 2. add comments; a second client sees them
  a.send({ t: "comment_add", session: sid, path: "note.txt", side: "new", line: 1, lineText: "hello", text: "Say it in French: bonjour" });
  a.send({ t: "comment_add", session: sid, path: "note.txt", side: "new", line: 1, lineText: "hello", text: "to delete" });
  await a.waitFor("2 comments", () => a.comments[sid]?.length === 2);
  const b = await connect();
  await b.waitFor("B sees comments (shared)", () => b.comments[sid]?.length === 2);
  check(true, "second client receives the stored comments on connect");
  check(a.comments[sid]!.every((c) => c.status === "open"), "new comments are open");

  // ---- 3. validation and deletion
  a.send({ t: "comment_add", session: sid, path: "note.txt", side: "new", line: 1, lineText: "hello", text: "   " });
  await a.waitFor("empty comment refused", () => a.errors.some((e) => e.includes("invalid message")));
  check(a.comments[sid]!.length === 2, "empty comment refused, nothing stored");
  const doomed = a.comments[sid]!.find((c) => c.text === "to delete")!;
  a.send({ t: "comment_delete", session: sid, id: doomed.id });
  await a.waitFor("deleted", () => a.comments[sid]?.length === 1);
  await b.waitFor("deletion broadcast", () => b.comments[sid]?.length === 1);
  check(true, "delete is broadcast to every client");
  b.ws.close();

  // ---- 4. restart the daemon: comments must survive
  a.ws.close();
  daemon.kill("SIGINT");
  await exited(daemon);
  daemon = await startDaemon();
  a = await connect();
  await a.waitFor("comments after restart", () => a.comments[sid]?.length === 1);
  check(a.comments[sid]![0].text === "Say it in French: bonjour" && a.comments[sid]![0].status === "open", "comment survived a daemon restart (still open)");
  // a session whose agent was running at shutdown is resumed by the daemon on its own (sessions.resumeOnStart): wait until it settles
  await a.waitFor("session settled after restart", () => ["idle", "suspended", "failed"].includes(a.sessions[0]?.state ?? ""), 60_000);
  check(a.sessions[0]?.state === "idle" || a.sessions[0]?.state === "suspended", "session is back after restart (auto-resumed or suspended)", `(${a.sessions[0]?.state})`);
  const turnsBefore = a.turnEnds(sid);

  // ---- 5. send the review (session auto-resumes), comment becomes sent, agent acts on it
  a.send({ t: "review_send", session: sid, general: "Keep the change minimal." });
  await a.waitFor("comment marked sent", () => a.comments[sid]?.[0]?.status === "sent");
  check(typeof a.comments[sid]![0].sentAt === "number", "comment is 'sent' with a timestamp once the agent accepted the prompt");
  // while it works, a second send is refused and nothing is duplicated
  a.errors.length = 0;
  a.send({ t: "review_send", session: sid, general: "again" });
  await a.waitFor("busy/no-comment refusal", () => a.errors.length > 0, 15_000);
  check(true, "second review_send refused", `(${a.errors[0]})`);
  await a.waitFor("review turn ended", () => a.turnEnds(sid) > turnsBefore && a.sessions[0]?.state === "idle", 180_000);
  const prompts = (a.events[sid] ?? []).filter((e) => e.kind === "user_prompt").map((e) => String(e.data.text));
  const reviews = prompts.filter((p) => p.startsWith("Code review of your changes"));
  check(reviews.length === 1, "exactly one review prompt reached the agent");
  const rp = reviews[0] ?? "";
  check(rp.includes("note.txt") && rp.includes("bonjour") && rp.includes("Keep the change minimal."), "prompt has file, quoted line, comment and general remark");
  a.send({ t: "diff", session: sid });
  await a.waitFor("diff", () => (a.diffs[sid] ?? "").includes("note.txt"));
  check(/bonjour/i.test(a.diffs[sid]!), "agent applied the comment (diff now contains 'bonjour')");

  // ---- 6. nothing left to send; resolve / reopen
  a.errors.length = 0;
  a.send({ t: "review_send", session: sid });
  await a.waitFor("nothing to send", () => a.errors.some((e) => e.includes("no open review comment")));
  check(true, "review_send with no open comment is refused");
  const id = a.comments[sid]![0].id;
  a.send({ t: "comment_status", session: sid, id, status: "resolved" });
  await a.waitFor("resolved", () => a.comments[sid]?.[0]?.status === "resolved");
  a.send({ t: "comment_status", session: sid, id, status: "open" });
  await a.waitFor("reopened", () => a.comments[sid]?.[0]?.status === "open");
  check(true, "resolve and reopen round-trip");

  // ---- 7. removing the session removes its comments
  a.send({ t: "close", session: sid, remove: true });
  await a.waitFor("session removed", () => a.sessions.length === 0);
  check(true, "session removed");
  a.ws.close();
} catch (e) {
  failures++;
  log("ERROR", e);
} finally {
  daemon.kill("SIGINT");
  await exited(daemon);
}
console.log(failures === 0 ? "\nALL CHECKS PASSED" : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
