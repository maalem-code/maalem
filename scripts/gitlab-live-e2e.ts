// Forge writes against a REAL GitLab project: comment, inline comment, review comment, approve, merge, close through the gitlab extension.
// usage: GITLAB_TOKEN=<personal access token, scope api> bun scripts/gitlab-live-e2e.ts <clone of a THROWAWAY project>
// The clone's `origin` must be the GitLab project (https or ssh) and a pushed branch `feature` must differ from `main` by a line added to README.md.
// It opens, comments on, approves, merges and closes merge requests in that project: never point it at a project you care about.
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import WebSocket from "ws";

const clone = process.argv[2];
const token = process.env.GITLAB_TOKEN;
if (!clone || !token) throw new Error("usage: GITLAB_TOKEN=… bun scripts/gitlab-live-e2e.ts <clone of a throwaway project>");
const PORT = 4360 + Math.floor(Math.random() * 8);
const dataDir = mkdtempSync(path.join(os.tmpdir(), "maalem-gitlab-"));
let failed = 0;
const check = (ok: boolean, what: string, extra = "") => (console.log(`${ok ? "PASS" : "FAIL"}  ${what}${ok ? "" : ` ${extra}`}`), ok || failed++);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

// where the project is: origin → host + path
const origin = execFileSync("git", ["-C", clone, "remote", "get-url", "origin"], { encoding: "utf8" }).trim();
const m = /^(?:https?:\/\/|ssh:\/\/)?(?:[^@/]+@)?([^/:]+)[/:](.+?)(?:\.git)?$/.exec(origin);
if (!m) throw new Error(`cannot read the origin: ${origin}`);
const [, host, project] = m as unknown as [string, string, string];
const api = (p: string, init: RequestInit = {}) =>
  fetch(`https://${host}/api/v4/projects/${encodeURIComponent(project)}${p}`, { ...init, headers: { "PRIVATE-TOKEN": token, "content-type": "application/json", ...(init.headers ?? {}) } }).then(async (r) => ({ status: r.status, body: (await r.json().catch(() => ({}))) as any }));
const openMr = async (title: string, branch: string) => {
  const r = await api("/merge_requests", { method: "POST", body: JSON.stringify({ source_branch: branch, target_branch: "main", title }) });
  if (r.status !== 201) throw new Error(`cannot open the merge request: ${r.status} ${JSON.stringify(r.body).slice(0, 200)}`);
  return r.body.iid as number;
};

const daemon: ChildProcess = spawn("bun", ["packages/daemon/src/main.ts"], { env: { ...process.env, PORT: String(PORT), MAALEM_DATA: dataDir, MAALEM_OWNER: "Tester", GITLAB_TOKEN: token, ...(host === "gitlab.com" ? {} : {}) }, stdio: ["ignore", "pipe", "inherit"] });
await new Promise<void>((resolve, reject) => {
  const t = setTimeout(() => reject(new Error("daemon did not start")), 20_000);
  daemon.stdout!.on("data", (d) => String(d).includes("maalem daemon") && (clearTimeout(t), resolve()));
});
const ownerToken = readFileSync(path.join(dataDir, "owner.token"), "utf8").trim();
const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`, { headers: { authorization: `Bearer ${ownerToken}` } });
let repos: { id: string }[] = [];
const replies: { type: string; data: any }[] = [];
const errors: string[] = [];
ws.on("message", (raw) => {
  const msg = JSON.parse(String(raw));
  if (msg.t === "repos") repos = msg.list;
  else if (msg.t === "ext" && msg.ext === "gitlab") replies.push({ type: msg.type, data: msg.data });
  else if (msg.t === "error") errors.push(msg.message);
});
await new Promise<void>((r) => ws.once("open", () => r()));
const send = (o: unknown) => ws.send(JSON.stringify(o));
async function call(type: string, data: unknown, expect: string) {
  replies.length = 0;
  errors.length = 0;
  send({ t: "ext", ext: "gitlab", type, data });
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

  const n1 = await openMr("Maalem forge test: merge", "feature");
  const list = await call("list", { repo: repoId, state: "open" }, "list");
  check(list.ok && list.data.prs.some((p: any) => p.number === n1), "the merge request shows in the list", JSON.stringify(list).slice(0, 200));
  const det = await call("detail", { repo: repoId, number: n1 }, "detail");
  check(det.ok && det.data.pr.title === "Maalem forge test: merge", "detail returns the merge request");
  const diff = await call("diff", { repo: repoId, number: n1 }, "diff");
  check(diff.ok && /^\+[^+]/m.test(diff.data.text), "diff returns the change");

  check((await call("comment", { repo: repoId, number: n1, body: "General comment from Maalem" }, "done")).ok, "comment accepted");
  const inl = await call("inline", { repo: repoId, number: n1, body: "Inline comment from Maalem", path: "README.md", line: 2, side: "new" }, "done");
  check(inl.ok, "inline comment accepted", JSON.stringify(inl));
  const rev = await call("review", { repo: repoId, number: n1, verdict: "comment", body: "Review comment from Maalem" }, "done");
  check(rev.ok, "review (comment) accepted", JSON.stringify(rev));
  const app = await call("review", { repo: repoId, number: n1, verdict: "approve", body: "" }, "done");
  console.log(`INFO  approving your own merge request: ${app.ok ? "accepted" : `refused (${(app as any).error})`}`);

  const notes = (await api(`/merge_requests/${n1}/notes?per_page=100`)).body as { body: string; type: string | null }[];
  check(notes.some((n) => n.body.includes("General comment from Maalem") && n.body.includes("Posté depuis Maalem par Tester")), "the general comment is on GitLab and signed with the Maalem user");
  check(notes.some((n) => n.body.includes("Review comment from Maalem")), "the review comment is on GitLab");
  check(notes.some((n) => n.body.includes("Inline comment from Maalem") && n.type === "DiffNote"), "the inline comment is a diff note on GitLab");

  const mg = await call("merge", { repo: repoId, number: n1, method: "merge" }, "done");
  check(mg.ok, "merge accepted", JSON.stringify(mg));
  await wait(2000); // GitLab merges asynchronously
  check((await api(`/merge_requests/${n1}`)).body.state === "merged", "GitLab shows the merge request as merged");

  // a second merge request to close: needs another branch with a commit
  const b = await api("/repository/branches", { method: "POST", body: JSON.stringify({ branch: `closeme-${Date.now()}`, ref: "main" }) });
  const branch = b.body.name as string;
  await api(`/repository/files/${encodeURIComponent("closeme.txt")}`, { method: "POST", body: JSON.stringify({ branch, content: "x\n", commit_message: "closeme" }) });
  const n2 = await openMr("Maalem forge test: close", branch);
  const cl = await call("close", { repo: repoId, number: n2 }, "done");
  check(cl.ok, "close accepted", JSON.stringify(cl));
  check((await api(`/merge_requests/${n2}`)).body.state === "closed", "GitLab shows the merge request as closed");
} catch (e) {
  failed++;
  console.log(`FAIL  ${(e as Error).message}`);
} finally {
  daemon.kill("SIGINT");
}
console.log(failed ? `\n${failed} CHECK(S) FAILED` : "\nALL CHECKS PASSED");
process.exit(failed ? 1 : 0);
