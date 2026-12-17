import { run, type Capabilities, type ForgeAdapter, type MergeMethod, type PrCheck, type PrComment, type PrDetail, type PrSummary } from "@maalem/ext-forge";

/** One REST call. The default implementation is the `gh` CLI, so credentials stay in gh's keyring and never reach us. */
export type Call = (dir: string, method: "GET" | "POST" | "PUT" | "PATCH", path: string, opts?: { body?: unknown; accept?: string }) => Promise<string>;

export const ghCall: Call = (dir, method, path, opts = {}) =>
  run("gh", ["api", "-X", method, ...(opts.accept ? ["-H", `Accept: ${opts.accept}`] : []), ...(opts.body !== undefined ? ["--input", "-"] : []), path], {
    cwd: dir,
    ...(opts.body !== undefined ? { input: JSON.stringify(opts.body) } : {}),
  });

// `{owner}/{repo}` are filled in by gh from the repository checked out in `dir`.
const P = (rest: string) => `repos/{owner}/{repo}/${rest}`;

interface GhUser { login?: string }
const login = (u: GhUser | null | undefined) => u?.login ?? "ghost";
const ms = (s: string | null | undefined) => (s ? Date.parse(s) : 0);

export function toSummary(p: any): PrSummary {
  return {
    number: p.number,
    title: p.title ?? "",
    author: login(p.user),
    state: p.merged_at ? "merged" : p.state === "open" ? "open" : "closed",
    draft: !!p.draft,
    head: p.head?.ref ?? "",
    base: p.base?.ref ?? "",
    updatedAt: ms(p.updated_at),
    url: p.html_url ?? "",
  };
}

export function toCheck(c: any): PrCheck {
  const status: PrCheck["status"] =
    c.status !== "completed" ? "pending"
    : c.conclusion === "success" ? "success"
    : ["failure", "timed_out", "cancelled", "action_required", "startup_failure"].includes(c.conclusion) ? "failure"
    : "neutral";
  return { name: c.name, status, ...(c.html_url ? { url: c.html_url } : {}) };
}

const VERDICT = { APPROVED: "approved", CHANGES_REQUESTED: "changes_requested", COMMENTED: "commented", DISMISSED: "dismissed" } as const;

export function toComments(issue: any[], inline: any[], reviews: any[]): PrComment[] {
  const out: PrComment[] = [];
  for (const c of issue) out.push({ id: `c${c.id}`, author: login(c.user), body: c.body ?? "", createdAt: ms(c.created_at), kind: "comment" });
  for (const c of inline) {
    const line = c.line ?? c.original_line;
    out.push({ id: `i${c.id}`, author: login(c.user), body: c.body ?? "", createdAt: ms(c.created_at), kind: "inline", path: c.path, ...(line ? { line } : {}), side: c.side === "LEFT" ? "old" : "new" });
  }
  for (const r of reviews) {
    const verdict = VERDICT[r.state as keyof typeof VERDICT];
    if (!verdict || r.state === "PENDING") continue;
    // a review that only carries inline comments has no text of its own: the comments show it already
    if (!r.body && verdict === "commented") continue;
    out.push({ id: `r${r.id}`, author: login(r.user), body: r.body ?? "", createdAt: ms(r.submitted_at), kind: "review", verdict });
  }
  return out.sort((a, b) => a.createdAt - b.createdAt);
}

/** Each person counts once, with their latest verdict. */
export function countApprovals(reviews: any[]): number {
  const last = new Map<string, string>();
  for (const r of [...reviews].sort((a, b) => ms(a.submitted_at) - ms(b.submitted_at))) {
    if (r.state === "APPROVED" || r.state === "CHANGES_REQUESTED" || r.state === "DISMISSED") last.set(login(r.user), r.state);
  }
  return [...last.values()].filter((s) => s === "APPROVED").length;
}

const CAPS: Capabilities = { requestChanges: true, mergeMethods: ["merge", "squash", "rebase"] };

export function githubAdapter(call: Call = ghCall): ForgeAdapter {
  const json = async (dir: string, path: string) => JSON.parse(await call(dir, "GET", path)) as any;
  const headSha = async (dir: string, n: number) => (await json(dir, P(`pulls/${n}`))).head.sha as string;

  return {
    capabilities: CAPS,
    async available() {
      try {
        await run("gh", ["auth", "status"], { timeoutMs: 10_000 });
        return { ok: true };
      } catch (e) {
        return { ok: false, reason: /ENOENT/.test(String(e)) ? "la CLI gh n'est pas installée (https://cli.github.com)" : "gh n'est pas connecté : lancez « gh auth login » sur la machine du daemon" };
      }
    },
    async list(dir, state) {
      const prs = await json(dir, P(`pulls?state=${state}&per_page=50&sort=updated&direction=desc`));
      return (prs as any[]).map(toSummary);
    },
    async detail(dir, n): Promise<PrDetail> {
      const pr = await json(dir, P(`pulls/${n}`));
      const sha: string = pr.head.sha;
      const [issue, inline, reviews, files, checks] = await Promise.all([
        json(dir, P(`issues/${n}/comments?per_page=100`)),
        json(dir, P(`pulls/${n}/comments?per_page=100`)),
        json(dir, P(`pulls/${n}/reviews?per_page=100`)),
        json(dir, P(`pulls/${n}/files?per_page=100`)),
        json(dir, P(`commits/${sha}/check-runs?per_page=100`)).catch(() => ({ check_runs: [] })),
      ]);
      return {
        ...toSummary(pr),
        body: pr.body ?? "",
        labels: (pr.labels ?? []).map((l: any) => l.name),
        reviewers: (pr.requested_reviewers ?? []).map((u: GhUser) => login(u)),
        checks: (checks.check_runs ?? []).map(toCheck),
        files: (files as any[]).map((f) => ({ path: f.filename, adds: f.additions, dels: f.deletions })),
        comments: toComments(issue, inline, reviews),
        mergeable: pr.merged_at ? false : (pr.mergeable ?? null),
        approvals: countApprovals(reviews),
      };
    },
    diff: (dir, n) => call(dir, "GET", P(`pulls/${n}`), { accept: "application/vnd.github.diff" }),
    async comment(dir, n, body) {
      await call(dir, "POST", P(`issues/${n}/comments`), { body: { body } });
    },
    async inline(dir, n, c) {
      await call(dir, "POST", P(`pulls/${n}/comments`), { body: { body: c.body, commit_id: await headSha(dir, n), path: c.path, line: c.line, side: c.side === "old" ? "LEFT" : "RIGHT" } });
    },
    async review(dir, n, r) {
      const event = { approve: "APPROVE", request_changes: "REQUEST_CHANGES", comment: "COMMENT" }[r.verdict];
      await call(dir, "POST", P(`pulls/${n}/reviews`), { body: { event, ...(r.body ? { body: r.body } : {}), commit_id: await headSha(dir, n) } });
    },
    async merge(dir, n, method: MergeMethod) {
      await call(dir, "PUT", P(`pulls/${n}/merge`), { body: { merge_method: method } });
    },
    async close(dir, n) {
      await call(dir, "PATCH", P(`pulls/${n}`), { body: { state: "closed" } });
    },
  };
}
