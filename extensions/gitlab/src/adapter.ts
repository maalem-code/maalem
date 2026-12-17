import { parseRemote, run, type Capabilities, type ForgeAdapter, type PrComment, type PrDetail, type PrFile, type PrState, type PrSummary } from "@maalem/ext-forge";

/**
 * GitLab merge requests through the REST API. Credentials: a personal access token (scope `api`) in the daemon's
 * environment (`GITLAB_TOKEN`), never in config files, never logged. Hosts: gitlab.com plus those listed in
 * `extensions.config.gitlab.hosts` (self-hosted instances).
 */
export interface GitlabOptions {
  token: () => string | undefined;
  hosts: () => string[];
  /** URL of the `origin` remote of a checkout. */
  remoteUrl: (dir: string) => Promise<string>;
  /** Base of the REST API of a host; overridable for tests. */
  apiBase: (host: string) => string;
  fetch: (url: string, init?: RequestInit) => Promise<Response>;
}

export const defaultOptions = (hosts: () => string[]): GitlabOptions => ({
  token: () => process.env.GITLAB_TOKEN || undefined,
  hosts,
  remoteUrl: async (dir) => (await run("git", ["remote", "get-url", "origin"], { cwd: dir, timeoutMs: 10_000 })).trim(),
  apiBase: (host) => `https://${host}/api/v4`,
  fetch: (url, init) => fetch(url, init),
});

const CAPS: Capabilities = { requestChanges: false, mergeMethods: ["merge", "squash"] };
const ms = (s: string | null | undefined) => (s ? Date.parse(s) : 0);

export function toState(s: string): PrState {
  return s === "opened" || s === "locked" ? "open" : s === "merged" ? "merged" : "closed";
}

export function toSummary(m: any): PrSummary {
  return {
    number: m.iid,
    title: m.title ?? "",
    author: m.author?.username ?? "ghost",
    state: toState(m.state),
    draft: !!(m.draft ?? m.work_in_progress),
    head: m.source_branch ?? "",
    base: m.target_branch ?? "",
    updatedAt: ms(m.updated_at),
    url: m.web_url ?? "",
  };
}

/** GitLab's per-file `diff` has hunks only; give each file the header git would. */
export function toUnifiedDiff(changes: any[]): string {
  return changes
    .map((c) => {
      const head = [`diff --git a/${c.old_path} b/${c.new_path}`];
      if (c.new_file) head.push("new file mode 100644");
      if (c.deleted_file) head.push("deleted file mode 100644");
      if (c.renamed_file) head.push(`rename from ${c.old_path}`, `rename to ${c.new_path}`);
      head.push(`--- ${c.new_file ? "/dev/null" : `a/${c.old_path}`}`, `+++ ${c.deleted_file ? "/dev/null" : `b/${c.new_path}`}`);
      const body = String(c.diff ?? "");
      return `${head.join("\n")}\n${body}${body.endsWith("\n") || !body ? "" : "\n"}`;
    })
    .join("");
}

export function countLines(diff: string): { adds: number; dels: number } {
  let adds = 0;
  let dels = 0;
  for (const l of diff.split("\n")) {
    if (l.startsWith("+") && !l.startsWith("+++")) adds++;
    else if (l.startsWith("-") && !l.startsWith("---")) dels++;
  }
  return { adds, dels };
}

export function toComments(notes: any[]): PrComment[] {
  return notes
    .filter((n) => !n.system)
    .map((n): PrComment => {
      const pos = n.position;
      const inline = pos && (pos.new_line || pos.old_line);
      return {
        id: `n${n.id}`,
        author: n.author?.username ?? "ghost",
        body: n.body ?? "",
        createdAt: ms(n.created_at),
        kind: inline ? "inline" : "comment",
        ...(inline ? { path: pos.new_line ? pos.new_path : pos.old_path, line: pos.new_line ?? pos.old_line, side: pos.new_line ? ("new" as const) : ("old" as const) } : {}),
      };
    })
    .sort((a, b) => a.createdAt - b.createdAt);
}

export function toMergeable(status: string | undefined): boolean | null {
  if (status === "mergeable") return true;
  if (!status || ["checking", "unchecked", "preparing", "approvals_syncing"].includes(status)) return null;
  return false;
}

export function gitlabAdapter(opts: GitlabOptions): ForgeAdapter {
  /** The API root of the project that `dir` is a checkout of. */
  async function project(dir: string): Promise<{ base: string; id: string }> {
    const r = parseRemote(await opts.remoteUrl(dir));
    if (!r) throw new Error("remote « origin » illisible");
    if (r.host !== "gitlab.com" && !opts.hosts().includes(r.host)) throw new Error(`${r.host} n'est pas un hôte GitLab déclaré (extensions.config.gitlab.hosts dans config.json)`);
    return { base: opts.apiBase(r.host), id: encodeURIComponent(r.path) };
  }
  async function api(dir: string, method: string, path: string, body?: unknown): Promise<any> {
    const token = opts.token();
    if (!token) throw new Error("GITLAB_TOKEN n'est pas défini");
    const { base, id } = await project(dir);
    const res = await opts.fetch(`${base}/projects/${id}/${path}`, {
      method,
      headers: { "PRIVATE-TOKEN": token, accept: "application/json", ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(30_000),
    });
    const text = await res.text();
    let data: any = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      /* not JSON */
    }
    if (!res.ok) {
      const detail = data?.message ?? data?.error ?? text.slice(0, 200);
      throw new Error(`GitLab ${res.status} : ${typeof detail === "string" ? detail : JSON.stringify(detail)}`.slice(0, 300));
    }
    return data;
  }
  const mr = (n: number) => `merge_requests/${n}`;

  return {
    capabilities: CAPS,
    async available() {
      return opts.token() ? { ok: true } : { ok: false, reason: "définissez GITLAB_TOKEN (jeton d'accès personnel, portée api) dans l'environnement du daemon, puis relancez-le" };
    },
    async list(dir, state) {
      const q = (s: string) => api(dir, "GET", `merge_requests?state=${s}&per_page=50&order_by=updated_at&sort=desc`) as Promise<any[]>;
      const lists = state === "open" ? [await q("opened")] : state === "closed" ? [await q("closed"), await q("merged")] : [await q("all")];
      return lists.flat().map(toSummary).sort((a, b) => b.updatedAt - a.updatedAt);
    },
    async detail(dir, n): Promise<PrDetail> {
      const [m, notes, approvals, changes] = await Promise.all([
        api(dir, "GET", mr(n)),
        api(dir, "GET", `${mr(n)}/notes?per_page=100&sort=asc`),
        api(dir, "GET", `${mr(n)}/approvals`).catch(() => ({ approved_by: [] })),
        api(dir, "GET", `${mr(n)}/changes`),
      ]);
      const files: PrFile[] = (changes.changes ?? []).map((c: any) => ({ path: c.new_path, ...countLines(String(c.diff ?? "")) }));
      const pipeline = m.head_pipeline;
      return {
        ...toSummary(m),
        body: m.description ?? "",
        labels: m.labels ?? [],
        reviewers: (m.reviewers ?? []).map((u: any) => u.username),
        checks: pipeline ? [{ name: "pipeline", status: pipeline.status === "success" ? "success" : ["failed", "canceled"].includes(pipeline.status) ? "failure" : ["skipped", "manual"].includes(pipeline.status) ? "neutral" : "pending", ...(pipeline.web_url ? { url: pipeline.web_url } : {}) }] : [],
        files,
        comments: toComments(notes),
        mergeable: m.state === "merged" ? false : toMergeable(m.detailed_merge_status),
        approvals: (approvals.approved_by ?? []).length,
      };
    },
    async diff(dir, n) {
      return toUnifiedDiff((await api(dir, "GET", `${mr(n)}/changes`)).changes ?? []);
    },
    async comment(dir, n, body) {
      await api(dir, "POST", `${mr(n)}/notes`, { body });
    },
    async inline(dir, n, c) {
      const m = await api(dir, "GET", `${mr(n)}/changes`);
      const refs = m.diff_refs;
      if (!refs) throw new Error("références de diff indisponibles (MR vide ?)");
      const change = (m.changes ?? []).find((x: any) => x.new_path === c.path || x.old_path === c.path);
      await api(dir, "POST", `${mr(n)}/discussions`, {
        body: c.body,
        position: { position_type: "text", base_sha: refs.base_sha, start_sha: refs.start_sha, head_sha: refs.head_sha, old_path: change?.old_path ?? c.path, new_path: change?.new_path ?? c.path, ...(c.side === "old" ? { old_line: c.line } : { new_line: c.line }) },
      });
    },
    async review(dir, n, r) {
      if (r.verdict === "request_changes") throw new Error("GitLab n'a pas de « demander des modifications »");
      if (r.verdict === "approve") {
        if (r.body) await api(dir, "POST", `${mr(n)}/notes`, { body: r.body });
        await api(dir, "POST", `${mr(n)}/approve`, {});
      } else await api(dir, "POST", `${mr(n)}/notes`, { body: r.body });
    },
    async merge(dir, n, method) {
      await api(dir, "PUT", `${mr(n)}/merge`, { squash: method === "squash", should_remove_source_branch: false });
    },
    async close(dir, n) {
      await api(dir, "PUT", mr(n), { state_event: "close" });
    },
  };
}
