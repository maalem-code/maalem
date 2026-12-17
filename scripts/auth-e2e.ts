// Accounts, authentication and authorship against a real daemon (no LLM call: sessions are created without a prompt).
// usage: bun scripts/auth-e2e.ts
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import WebSocket from "ws";

const PORT = 4399;
const root = mkdtempSync(path.join(os.tmpdir(), "maalem-auth-"));
const dataDir = path.join(root, "data");
const t0 = Date.now();
const log = (...a: unknown[]) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...a);
let failures = 0;
const check = (ok: boolean, what: string, extra = "") => {
  if (!ok) failures++;
  log(ok ? "PASS" : "FAIL", what, extra);
};
const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-c", "user.name=machine", "-c", "user.email=machine@host", ...a], { cwd, encoding: "utf8" }).trim();
const repo = path.join(root, "app");
execFileSync("mkdir", ["-p", repo]);
git(repo, "init", "-q");
writeFileSync(path.join(repo, "README.md"), "# app\n");
git(repo, "add", ".");
git(repo, "commit", "-q", "-m", "init");
const repoRoot = git(repo, "rev-parse", "--show-toplevel");

function startDaemon(extra: Record<string, string> = {}): Promise<ChildProcess> {
  const child = spawn("bun", ["packages/daemon/src/main.ts"], { env: { ...process.env, PORT: String(PORT), MAALEM_DATA: dataDir, MAALEM_OWNER: "Lionel", ...extra }, stdio: ["ignore", "pipe", "pipe"] });
  child.stderr!.on("data", (d) => process.stderr.write(`  [daemon] ${d}`));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("daemon did not start")), 20_000);
    let out = "";
    child.stdout!.on("data", (d) => {
      out += d;
      (child as any).out = out;
      if (out.includes("maalem daemon")) (clearTimeout(timer), resolve(child));
    });
  });
}
const stop = (c: ChildProcess) => new Promise<void>((r) => (c.once("exit", () => r()), c.kill("SIGINT")));
const base = `http://127.0.0.1:${PORT}`;
const post = (p: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(base + p, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

class Client {
  ws: WebSocket;
  me: any;
  users: any[] = [];
  sessions: any[] = [];
  comments: Record<string, any[]> = {};
  handoffs: any[] = [];
  tokens: any[] = [];
  errors: string[] = [];
  closeCode?: number;
  constructor(auth: { token?: string; cookie?: string; origin?: string }) {
    const headers: Record<string, string> = {};
    if (auth.token) headers.authorization = `Bearer ${auth.token}`;
    if (auth.cookie) headers.cookie = auth.cookie;
    if (auth.origin) headers.origin = auth.origin;
    this.ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`, { headers });
    this.ws.on("message", (raw) => {
      const m = JSON.parse(String(raw));
      if (m.t === "me") this.me = m.user;
      else if (m.t === "users") this.users = m.list;
      else if (m.t === "sessions") this.sessions = m.list;
      else if (m.t === "comments") this.comments[m.session] = m.list;
      else if (m.t === "user_token") this.tokens.push(m);
      else if (m.t === "error") this.errors.push(m.message);
    });
    this.ws.on("close", (code) => (this.closeCode = code));
  }
  opened() {
    return new Promise<boolean>((r) => {
      this.ws.once("open", () => r(true));
      this.ws.once("unexpected-response", () => r(false));
      this.ws.once("error", () => r(false));
    });
  }
  send(o: unknown) {
    this.ws.send(JSON.stringify(o));
  }
  async waitFor(what: string, pred: () => boolean, ms = 30_000) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (pred()) return;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error(`timeout waiting for: ${what}`);
  }
  async expectError(what: string, action: () => void, needle: string) {
    this.errors.length = 0;
    action();
    await this.waitFor(what, () => this.errors.length > 0, 10_000);
    check(this.errors[0]!.includes(needle), what, `(${this.errors[0]})`);
  }
}

let daemon = await startDaemon();
try {
  // ---- 1. first start
  const tokenFile = path.join(dataDir, "owner.token");
  const ownerToken = readFileSync(tokenFile, "utf8").trim();
  check(existsSync(tokenFile) && (statSync(tokenFile).mode & 0o777) === 0o600, "owner token written to a 0600 file");
  const banner = (daemon as any).out as string;
  check(banner.includes(`#token=${ownerToken}`), "the login link is printed once at first start");

  // ---- 2. HTTP: everything but the static bundle needs a login
  check((await fetch(`${base}/api/me`)).status === 401, "/api/me without credentials is 401");
  check((await fetch(`${base}/api/config`)).status === 401, "/api/config (leaks the default repo path) is 401 without credentials");
  check((await fetch(`${base}/`)).status !== 401, "the static UI bundle is public (it holds no secret)");
  check((await fetch(`${base}/api/me`, { headers: { authorization: `Bearer ${ownerToken}` } })).status === 200, "bearer token accepted");
  check((await fetch(`${base}/api/me`, { headers: { authorization: "Bearer nope" } })).status === 401, "wrong bearer rejected");
  const bad = await post("/api/login", { token: "mlm_wrong" });
  check(bad.status === 401 && !bad.headers.get("set-cookie"), "wrong token: 401, no cookie");
  check((await post("/api/login", { token: ownerToken }, { origin: "http://evil.example" })).status === 403, "login from another origin refused");
  const ok = await post("/api/login", { token: ownerToken });
  const setCookie = ok.headers.get("set-cookie") ?? "";
  check(ok.status === 200 && /HttpOnly/.test(setCookie) && /SameSite=Strict/.test(setCookie) && !/Secure/.test(setCookie), "login sets an HttpOnly SameSite=Strict cookie", setCookie.replace(ownerToken, "…"));
  const cookie = setCookie.split(";")[0]!;
  check(((await (await fetch(`${base}/api/me`, { headers: { cookie } })).json()) as any).user.name === "Lionel", "cookie identifies the owner");
  check((await post("/api/login", { token: ownerToken }, { "x-forwarded-proto": "https" })).headers.get("set-cookie")!.includes("Secure"), "behind HTTPS the cookie is Secure");

  // ---- 3. WebSocket
  const none = new Client({});
  check((await none.opened()) === false, "WebSocket without credentials refused");
  const cross = new Client({ cookie, origin: "http://evil.example" });
  check((await cross.opened()) === false, "cross-site WebSocket refused even with a valid cookie");
  const lionel = new Client({ cookie, origin: base });
  check(await lionel.opened(), "browser-style connection (cookie + same origin) accepted");
  await lionel.waitFor("me", () => !!lionel.me);
  check(lionel.me.role === "admin" && lionel.me.name === "Lionel", "server tells the page who it is");

  // ---- 4. team management
  lionel.send({ t: "user_create", name: "Bob", email: "bob@team.io", role: "member" });
  await lionel.waitFor("bob token", () => lionel.tokens.length === 1);
  const bobToken = lionel.tokens[0].token as string;
  check(bobToken.startsWith("mlm_") && !JSON.stringify(lionel.users).includes(bobToken), "the new token is sent once, to the admin, and is not in the user list");
  await lionel.expectError("duplicate name refused", () => lionel.send({ t: "user_create", name: "bob", role: "member" }), "already taken");
  const bob = new Client({ token: bobToken });
  check(await bob.opened(), "Bob connects with his token");
  await bob.waitFor("bob me", () => !!bob.me);
  await lionel.waitFor("bob online", () => lionel.users.find((u) => u.name === "Bob")?.online === true);
  check(true, "presence: Bob shows as online");
  check(bob.me.role === "member" && bob.me.email === "bob@team.io", "Bob is a member");
  await bob.expectError("a member cannot create users", () => bob.send({ t: "user_create", name: "Eve", role: "member" }), "only an admin");
  await bob.expectError("a member cannot register repositories", () => bob.send({ t: "repo_add", path: repoRoot }), "only an admin");
  const bobId = bob.me.id as string;
  await bob.expectError("a member cannot promote himself", () => bob.send({ t: "user_update", id: bobId, role: "admin" }), "only an admin");
  await lionel.expectError("the last admin cannot be revoked", () => lionel.send({ t: "user_revoke", id: lionel.me.id }), "at least one admin");

  // ---- 5. authorship
  lionel.send({ t: "repo_add", path: repoRoot });
  
  await new Promise((r) => setTimeout(r, 500));
  bob.send({ t: "create", repo: repoRoot });
  await bob.waitFor("bob session", () => bob.sessions.length === 1);
  const S = bob.sessions[0].id as string;
  check(bob.sessions[0].createdBy === bobId, "a session records who started it");
  await bob.waitFor("session idle", () => bob.sessions.find((s) => s.id === S)?.state === "idle", 60_000);
  bob.send({ t: "comment_add", session: S, path: "README.md", side: "new", line: 1, lineText: "# app", text: "bob's remark" });
  await bob.waitFor("comment", () => (bob.comments[S] ?? []).length === 1);
  check(bob.comments[S]![0].author === bobId, "a review comment records its author");
  await lionel.waitFor("lionel sees the comment", () => (lionel.comments[S] ?? []).length === 1).catch(() => {});
  const cid = bob.comments[S]![0].id as string;
  // carol, another member, cannot delete Bob's comment nor remove Bob's session
  lionel.send({ t: "user_create", name: "Carol", role: "member" });
  await lionel.waitFor("carol token", () => lionel.tokens.length === 2);
  const carol = new Client({ token: lionel.tokens[1].token });
  await carol.opened();
  await carol.waitFor("carol me", () => !!carol.me);
  carol.send({ t: "hello", cursors: {} });
  await carol.waitFor("carol sees session", () => carol.sessions.length === 1);
  await carol.expectError("another member cannot delete Bob's comment", () => carol.send({ t: "comment_delete", session: S, id: cid }), "only the author");
  await carol.expectError("another member cannot remove Bob's session", () => carol.send({ t: "close", session: S, remove: true }), "only the person who started");

  // commits are attributed to the person who clicked
  const wt = bob.sessions[0].mounts[0].worktree as string;
  writeFileSync(path.join(wt, "bob.txt"), "b");
  bob.send({ t: "delivery_commit", session: S, mount: bob.sessions[0].mounts[0].name, message: "Bob's change" });
  await new Promise((r) => setTimeout(r, 1500));
  const branch = bob.sessions[0].mounts[0].branch;
  check(git(repoRoot, "log", "-1", "--format=%an <%ae>", branch) === "Bob <bob@team.io>", "the commit author is the user who committed", git(repoRoot, "log", "-1", "--format=%an <%ae>", branch));
  check(git(repoRoot, "log", "-1", "--format=%cn", branch) !== "Bob", "the committer is not rewritten (it stays the machine's git identity)");

  // ---- 6. revocation and rotation act immediately
  lionel.send({ t: "user_rotate", id: bobId });
  await lionel.waitFor("rotated token", () => lionel.tokens.length === 3);
  await bob.waitFor("bob dropped", () => bob.closeCode !== undefined, 5000);
  check(bob.closeCode === 4401, "rotating a token closes the user's open pages");
  check((await fetch(`${base}/api/me`, { headers: { authorization: `Bearer ${bobToken}` } })).status === 401, "the old token is dead");
  const bob2 = new Client({ token: lionel.tokens[2].token });
  check(await bob2.opened(), "the new token works");
  await bob2.waitFor("bob2 me", () => !!bob2.me);
  lionel.send({ t: "user_revoke", id: bobId });
  await bob2.waitFor("bob2 dropped", () => bob2.closeCode !== undefined, 5000);
  check((await new Client({ token: lionel.tokens[2].token }).opened()) === false, "a revoked user can never come back");
  await lionel.waitFor("bob revoked in list", () => lionel.users.find((u) => u.id === bobId)?.revoked === true);
  check(lionel.comments[S]?.[0]?.author === bobId && lionel.users.some((u) => u.id === bobId && u.name === "Bob"), "his name stays attached to what he did");
  carol.send({ t: "close", session: S, remove: true });
  await carol.expectError("still refused for Carol after Bob is revoked", () => carol.send({ t: "close", session: S, remove: true }), "only the person who started");
  lionel.send({ t: "close", session: S, remove: true });
  await lionel.waitFor("admin removed it", () => lionel.sessions.length === 0);
  check(true, "an admin can remove anyone's session");

  // ---- 7. brute force
  let last = 0;
  for (let i = 0; i < 12; i++) last = (await post("/api/login", { token: `mlm_guess_${i}` })).status;
  check(last === 429, "repeated wrong tokens get rate limited");
  check((await post("/api/login", { token: ownerToken })).status === 429, "…even with the right token, until the window passes");

  // ---- 8. restart keeps accounts; owner file consumed by rotation
  await stop(daemon);
  daemon = await startDaemon();
  check((await fetch(`${base}/api/me`, { headers: { authorization: `Bearer ${ownerToken}` } })).status === 200, "accounts and tokens survive a restart");
  check(!(daemon as any).out.includes("first start"), "no second bootstrap");
  const l2 = new Client({ token: ownerToken });
  await l2.opened();
  await l2.waitFor("me", () => !!l2.me);
  l2.send({ t: "user_rotate", id: l2.me.id });
  await l2.waitFor("rotated", () => l2.tokens.length === 1);
  check(!existsSync(tokenFile), "owner.token is removed when its token is rotated");
  for (const c of [none, cross, lionel, carol, l2]) c.ws.close();
} finally {
  daemon.kill("SIGINT");
}
log(failures ? `${failures} CHECK(S) FAILED` : "ALL CHECKS PASSED");
process.exit(failures ? 1 : 0);
