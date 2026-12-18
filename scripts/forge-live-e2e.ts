// Forge writes against a REAL GitHub repository: comment, inline comment, review, merge, close through the github extension.
// usage: bun scripts/forge-live-e2e.ts <path-to-a-clone-of-a-THROWAWAY-repo-with-a-pushed-branch-named-feature>
// It opens, comments on, merges and closes pull requests in that repository: never point it at a repository you care about.
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import WebSocket from "ws";

const clone = process.argv[2];
if (!clone) throw new Error("usage: forge-live-e2e.ts <clone of a throwaway repository>");
const PORT = 4370 + Math.floor(Math.random() * 8);
const dataDir = mkdtempSync(path.join(os.tmpdir(), "maalem-forge-"));
let failed = 0;
const check = (ok: boolean, what: string, extra = "") => (console.log(`${ok ? "PASS" : "FAIL"}  ${what}${ok ? "" : ` ${extra}`}`), ok || failed++);
const gh = (...a: string[]) => execFileSync("gh", a, { cwd: clone, encoding: "utf8" }).trim();
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

const daemon: ChildProcess = spawn("bun", ["packages/daemon/src/main.ts"], { env: { ...process.env, PORT: String(PORT), MAALEM_DATA: dataDir, MAALEM_OWNER: "Tester" }, stdio: ["ignore", "pipe", "inherit"] });
await new Promise<void>((resolve, reject) => {
  const t = setTimeout(() => reject(new Error("daemon did not start")), 20_000);
  daemon.stdout!.on("data", (d) => String(d).includes("maalem daemon") && (clearTimeout(t), resolve()));
});
const token = readFileSync(path.join(dataDir, "owner.token"), "utf8").trim();
const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`, { headers: { authorization: `Bearer ${token}` } });
let repos: { id: string; path: string }[] = [];
const replies: { type: string; data: any }[] = [];
const errors: string[] = [];
ws.on("message", (raw) => {
  const m = JSON.parse(String(raw));
  if (m.t === "repos") repos = m.list;
  else if (m.t === "ext" && m.ext === "github") replies.push({ type: m.type, data: m.data });
  else if (m.t === "error") errors.push(m.message);
});
await new Promise<void>((r) => ws.once("open", () => r()));
const send = (o: unknown) => ws.send(JSON.stringify(o));
/** Sends an extension request and waits for its answer type (or an error). */
async function call(type: string, data: unknown, expect: string) {
  replies.length = 0;
  errors.length = 0;
  send({ t: "ext", ext: "github", type, data });
  for (let i = 0; i < 300; i++) {
    const r = replies.find((x) => x.type === expect);
    if (r) return { ok: true as const, data: r.data };
    if (errors.length) return { ok: false as const, error: errors[0]! };
    await wait(100);
  }
  return { ok: false as const, error: "timeout" };
}

try {
  send({ t: "repo_add", path: clone });
  for (let i = 0; i < 50 && !repos.length; i++) await wait(100);
  const repoId = repos[0]!.id;
  const openPr = (title: string, branch: string) => gh("pr", "create", "--head", branch, "--base", "main", "--title", title, "--body", "throwaway test").split("/").pop()!;

  // 1. list/detail/diff on a PR that exists
  const n1 = Number(openPr("Maalem forge test: merge", "feature"));
  const list = await call("list", { repo: repoId, state: "open" }, "list");
  check(list.ok && list.data.prs.some((p: any) => p.number === n1), "the pull request shows in the list");
  const det = await call("detail", { repo: repoId, number: n1 }, "detail");
  check(det.ok && det.data.pr.title === "Maalem forge test: merge", "detail returns the pull request");
  const diff = await call("diff", { repo: repoId, number: n1 }, "diff");
  check(diff.ok && diff.data.text.includes("+change"), "diff returns the change");

  // 2. writes
  const com = await call("comment", { repo: repoId, number: n1, body: "General comment from Maalem" }, "done");
  check(com.ok, "comment accepted", JSON.stringify(com));
  const inl = await call("inline", { repo: repoId, number: n1, body: "Inline comment from Maalem", path: "README.md", line: 2, side: "new" }, "done");
  check(inl.ok, "inline comment accepted", JSON.stringify(inl));
  const rev = await call("review", { repo: repoId, number: n1, verdict: "comment", body: "Review comment from Maalem" }, "done");
  check(rev.ok, "review (comment) accepted", JSON.stringify(rev));
  const app = await call("review", { repo: repoId, number: n1, verdict: "approve", body: "" }, "done");
  console.log(`INFO  approving a pull request opened by the same account: ${app.ok ? "accepted" : `refused (${(app as any).error})`}`);
  const view = JSON.parse(gh("pr", "view", String(n1), "--json", "comments,reviews"));
  check(view.comments.some((c: any) => c.body.includes("General comment from Maalem") && c.body.includes("Posté depuis Maalem par Tester")), "the general comment is on GitHub and signed with the Maalem user");
  check(view.reviews.some((r: any) => r.body.includes("Review comment from Maalem")), "the review is on GitHub");
  const inlineSeen = gh("api", `repos/{owner}/{repo}/pulls/${n1}/comments`).includes("Inline comment from Maalem");
  check(inlineSeen, "the inline comment is on GitHub");

  // 3. merge (admin)
  const mg = await call("merge", { repo: repoId, number: n1, method: "squash" }, "done");
  check(mg.ok, "merge accepted", JSON.stringify(mg));
  check(JSON.parse(gh("pr", "view", String(n1), "--json", "state")).state === "MERGED", "GitHub shows the pull request as merged");

  // 4. close, on a second pull request
  gh("api", "-X", "POST", "repos/{owner}/{repo}/git/refs", "-f", "ref=refs/heads/closeme", "-f", `sha=${gh("api", "repos/{owner}/{repo}/git/ref/heads/main", "--jq", ".object.sha")}`);
  const sha = gh("api", "repos/{owner}/{repo}/git/ref/heads/closeme", "--jq", ".object.sha");
  gh("api", "-X", "PUT", "repos/{owner}/{repo}/contents/closeme.txt", "-f", "message=closeme", "-f", `content=${Buffer.from("x\n").toString("base64")}`, "-f", "branch=closeme");
  void sha;
  const n2 = Number(openPr("Maalem forge test: close", "closeme"));
  const cl = await call("close", { repo: repoId, number: n2 }, "done");
  check(cl.ok, "close accepted", JSON.stringify(cl));
  check(JSON.parse(gh("pr", "view", String(n2), "--json", "state")).state === "CLOSED", "GitHub shows the pull request as closed");
} catch (e) {
  failed++;
  console.log(`FAIL  ${(e as Error).message}`);
} finally {
  daemon.kill("SIGINT");
}
console.log(failed ? `\n${failed} CHECK(S) FAILED` : "\nALL CHECKS PASSED");
process.exit(failed ? 1 : 0);
