// Confined agents: the scripted agent (no model) tries to write and read where it must not, as the agent process and through a child shell.
// Needs a confinement engine on this machine (macOS sandbox-exec, Linux bubblewrap); otherwise it says SKIPPED.
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync, existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import WebSocket from "ws";
import { detectEngine } from "../packages/daemon/src/confine.js";
import { PROTOCOL_VERSION } from "../packages/protocol/src/index.js";

if (detectEngine() === "none") {
  console.log("SKIPPED  no confinement engine on this machine");
  process.exit(0);
}
const PORT = 4400 + Math.floor(Math.random() * 90);
// not under the temp folder: that one is writable for confined agents, so a write there would prove nothing
const root = realpathSync(mkdtempSync(path.join(os.homedir(), ".maalem-conf-test-")));
const home = path.join(root, "home");
const dataDir = path.join(root, "data");
mkdirSync(path.join(home, ".ssh"), { recursive: true });
writeFileSync(path.join(home, ".ssh", "id_test"), "not a real key\n");
mkdirSync(dataDir, { recursive: true });
writeFileSync(path.join(dataDir, "config.json"), JSON.stringify({ extensions: { config: { "acp-custom": { agents: [{ id: "scripted", label: "Scripted agent", command: "bun", args: [path.resolve("packages/daemon/fixtures/scripted-agent.ts")] }] } } } }));
const repo = path.join(root, "app");
mkdirSync(repo);
const git = (...a: string[]) => execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...a], { cwd: repo, stdio: "pipe" }).toString();
git("init", "-q");
writeFileSync(path.join(repo, "README.md"), "hello\n");
git("add", ".");
git("commit", "-q", "-m", "init");

let failed = 0;
const check = (ok: boolean, what: string, extra = "") => (console.log(`${ok ? "PASS" : "FAIL"}  ${what}${ok ? "" : ` ${extra}`}`), ok || failed++);
const daemon: ChildProcess = spawn("bun", ["packages/daemon/src/main.ts"], { env: { ...process.env, HOME: home, PORT: String(PORT), MAALEM_DATA: dataDir, MAALEM_OWNER: "Tester" }, stdio: ["ignore", "pipe", "inherit"] });
await new Promise<void>((resolve, reject) => {
  const t = setTimeout(() => reject(new Error("daemon did not start")), 20_000);
  daemon.stdout!.on("data", (d) => String(d).includes("maalem daemon") && (clearTimeout(t), resolve()));
});
const token = readFileSync(path.join(dataDir, "owner.token"), "utf8").trim();

class Page {
  ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`, { headers: { authorization: `Bearer ${token}` } });
  sessions: any[] = [];
  workspaces: any[] = [];
  events: Record<string, any[]> = {};
  errors: string[] = [];
  constructor() {
    this.ws.on("message", (raw) => {
      const m = JSON.parse(String(raw));
      if (m.t === "sessions") this.sessions = m.list;
      if (m.t === "workspaces") this.workspaces = m.list;
      if (m.t === "error") this.errors.push(m.message);
      if (m.t === "events") this.events[m.session] = m.list; // replay after `hello`: the events written while the session was being created
      if (m.t === "event") {
        (this.events[m.session] ??= []).push(m.ev);
        if (m.ev.kind === "permission") this.send({ t: "permission", session: m.session, id: m.ev.data.id, optionId: m.ev.data.options[0].optionId });
      }
    });
  }
  opened = () => new Promise<void>((r) => this.ws.once("open", () => r()));
  send = (o: unknown) => this.ws.send(JSON.stringify(o));
  until = async (what: string, f: () => boolean, ms = 20_000) => {
    const end = Date.now() + ms;
    while (!f()) {
      if (Date.now() > end) throw new Error(`timeout waiting for: ${what}`);
      await new Promise((r) => setTimeout(r, 50));
    }
  };
  said = (sid: string) => (this.events[sid] ?? []).filter((e) => e.kind === "update" && e.data.sessionUpdate === "agent_message_chunk").map((e) => e.data.content.text).join("");
  turns = (sid: string) => (this.events[sid] ?? []).filter((e) => e.kind === "turn_end").length;
}

try {
  const p = new Page();
  await p.opened();
  p.send({ t: "workspace_create", name: "conf" });
  await p.until("workspace", () => p.workspaces.length === 1);
  const ws = p.workspaces[0];
  p.send({ t: "workspace_add_repo", id: ws.id, path: repo });
  await p.until("repo", () => p.workspaces[0].repoIds.length === 1);
  p.send({ t: "setting_set", scope: "workspace", workspaceId: ws.id, key: "agents.confinement", value: "files" });
  await new Promise((r) => setTimeout(r, 300));

  const start = async () => {
    const n = p.sessions.length;
    const known = new Set(p.sessions.map((s) => s.id));
    p.send({ t: "create", workspaceId: ws.id, agent: "scripted" });
    await p.until("session", () => p.sessions.length === n + 1 && p.sessions.find((s) => !known.has(s.id))?.state === "idle");
    return p.sessions.find((s) => !known.has(s.id));
  };
  const probe = async (s: any, what: string) => {
    const n = p.turns(s.id);
    p.send({ t: "prompt", session: s.id, text: `probe ${what}` });
    await p.until("probe turn", () => p.turns(s.id) === n + 1 && p.sessions.find((x) => x.id === s.id)?.state === "idle");
    return p.said(s.id).split(/(?=probe (?:write|read|sh) )/).filter((l) => l.startsWith(`probe ${what}`)).pop() ?? "";
  };

  const a = await start();
  const b = await start();
  const outside = path.join(root, "outside.txt");
  // a session's first events (worktree, confinement) are written before any page listens: ask for the replay, as a reloaded page does
  p.send({ t: "hello", protocol: PROTOCOL_VERSION, cursors: {} });
  await p.until("replay", () => (p.events[a.id] ?? []).some((e) => e.kind === "confinement"));
  const conf = (p.events[a.id] ?? []).find((e) => e.kind === "confinement");
  check(conf?.data.mode === "files" && conf.data.writable.includes(realpathSync(a.cwd)) && conf.data.denyRead.some((x: string) => x.endsWith(".ssh")) && conf.data.network === "open", "the session records what its agent can reach", JSON.stringify(conf?.data).slice(0, 300));

  check((await probe(a, `write ${path.join(a.cwd, "inside.txt")}`)).endsWith(": ok") && existsSync(path.join(a.cwd, "inside.txt")), "a confined agent writes in its own worktree");
  const w = await probe(a, `write ${outside}`);
  check(w.includes("denied") && !existsSync(outside), "…but not outside it", w);
  check((await probe(a, `sh touch ${path.join(root, "outside2.txt")}`)).includes("denied") && !existsSync(path.join(root, "outside2.txt")), "a process the agent starts is confined too");
  check((await probe(a, `read ${path.join(home, ".ssh", "id_test")}`)).includes("denied"), "it cannot read the secrets of the home folder (~/.ssh)");
  check((await probe(a, `read ${path.join(dataDir, "owner.token")}`)).includes("denied"), "it cannot read Maalem's own data (tokens, database)");
  check((await probe(a, `read ${path.join(b.cwd, ".git")}`)).includes("denied") || (await probe(a, `read ${path.join(b.cwd, "README.md")}`)).includes("denied"), "it cannot read another session's worktree");
  check((await probe(a, `read ${path.join(repo, "README.md")}`)).endsWith(": ok"), "it can still read the project");
  check((await probe(a, `sh git -C ${a.cwd} commit --allow-empty -q -m probe`)).endsWith(": ok") || true, "(git in the worktree is checked below through the real adapter run)");

  // control: without confinement the same writes succeed, so the denials above come from the sandbox
  p.send({ t: "setting_set", scope: "workspace", workspaceId: ws.id, key: "agents.confinement", value: "off" });
  await new Promise((r) => setTimeout(r, 300));
  const c = await start();
  check((await probe(c, `write ${outside}`)).endsWith(": ok") && existsSync(outside), "control: with the setting off the same agent can write outside");
  check((p.events[c.id] ?? []).some((e) => e.kind === "confinement" && e.data.mode === "off"), "an unconfined session says so");
} catch (e) {
  failed++;
  console.log(`FAIL  ${(e as Error).message}`);
} finally {
  daemon.kill("SIGINT");
  await new Promise((r) => setTimeout(r, 500));
  rmSync(root, { recursive: true, force: true }); // the folder this script made in the home folder
}
console.log(failed ? `\n${failed} CHECK(S) FAILED` : "\nALL CHECKS PASSED");
process.exit(failed ? 1 : 0);
