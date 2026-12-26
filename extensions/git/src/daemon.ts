import { defineExtension, type ExtRequest } from "@maalem/ext-api";
import { z } from "zod";
import { git, isHash, LOG_FORMAT, parseBlame, parseLog, parseNumstat } from "./git.js";

const Hash = z.string().refine(isHash, "not a commit hash");
const Path = z.string().min(1).max(1000).refine((p) => !p.includes("\0"), "bad path");
const Repo = z.object({ repo: z.string().max(100) });
const LogReq = Repo.extend({ limit: z.number().int().min(1).max(1000).default(200), skip: z.number().int().min(0).max(100_000).default(0) });
const CommitReq = Repo.extend({ hash: Hash });
const DiffReq = CommitReq.extend({ path: Path.optional() });
const BlameReq = CommitReq.extend({ path: Path });

const MAX_DIFF = 600_000;
const MAX_BLAME_LINES = 5000;
const MAX_FILES = 5000;

/** The repository behind an id: only registered repositories can be read. */
function repoDir(req: ExtRequest, id: string): string {
  const r = req.repos().find((x) => x.id === id);
  if (!r) throw new Error("unknown repository");
  return r.path;
}

export default defineExtension({
  id: "git",
  name: "Git",
  version: "0.1.0",
  description: "Commit graph of the workspace repositories (including session branches and remote branches), with messages, diffs and blame.",
  activate(ctx) {
    return {
      settings: [{ key: "git.pollSeconds", label: "Rafraîchissement du graphe Git", description: "Intervalle, en secondes, entre deux relectures de l'historique quand l'onglet Git est visible.", category: "Git", scopes: ["application", "user"], type: "number", default: 4, min: 2, max: 120 }],
      handlers: {
        // The history of all refs, newest first, `limit` commits from `skip`.
        async log(data, req) {
          const { repo, limit, skip } = LogReq.parse(data);
          const cwd = repoDir(req, repo);
          const remotes = (await git(cwd, ["remote"])).split("\n").filter(Boolean);
          const out = await git(cwd, ["log", "--exclude=refs/stash", "--exclude=refs/maalem/*", "--all", "--date-order", `--skip=${skip}`, `-n`, String(limit + 1), `--format=${LOG_FORMAT}`]).catch((e: Error) => {
            if (/does not have any commits|bad default revision/.test(e.message)) return "";
            throw e;
          });
          const commits = parseLog(out, remotes);
          const hasMore = commits.length > limit;
          const urls = await git(cwd, ["remote", "-v"]).catch(() => "");
          req.reply("log", { repo, skip, commits: commits.slice(0, limit), hasMore, remotes, remoteUrls: [...new Set(urls.split("\n").filter((l) => l.endsWith("(fetch)")).map((l) => l.replace(/\s+\(fetch\)$/, "").replace(/\s+/, " ")))] });
        },

        // Full message and changed files of one commit.
        async commit(data, req) {
          const { repo, hash } = CommitReq.parse(data);
          const cwd = repoDir(req, repo);
          const [body, stat] = await Promise.all([
            git(cwd, ["show", "-s", "--format=%B", hash]),
            git(cwd, ["show", "--first-parent", "-m", "-M", "--numstat", "--format=", hash]),
          ]);
          req.reply("commit", { repo, hash, body: body.trimEnd(), files: parseNumstat(stat).slice(0, MAX_FILES) });
        },

        // Unified diff of a commit (against its first parent), optionally for one file.
        async diff(data, req) {
          const { repo, hash, path } = DiffReq.parse(data);
          const cwd = repoDir(req, repo);
          const text = await git(cwd, ["show", "--first-parent", "-m", "-M", "--no-ext-diff", "--no-textconv", "--format=", "--patch", hash, ...(path ? ["--", path] : [])], { maxBytes: MAX_DIFF + 1 });
          req.reply("diff", { repo, hash, path: path ?? null, text: text.slice(0, MAX_DIFF), truncated: text.length > MAX_DIFF });
        },

        // Who last touched each line of a file, as of a commit.
        async blame(data, req) {
          const { repo, hash, path } = BlameReq.parse(data);
          const cwd = repoDir(req, repo);
          const out = await git(cwd, ["blame", "--line-porcelain", "--no-textconv", hash, "--", path], { maxBytes: 64 * 1024 * 1024 });
          const lines = parseBlame(out);
          req.reply("blame", { repo, hash, path, lines: lines.slice(0, MAX_BLAME_LINES), truncated: lines.length > MAX_BLAME_LINES });
        },

        // Files of a commit's tree, to pick one for blame.
        async files(data, req) {
          const { repo, hash } = CommitReq.parse(data);
          const out = await git(repoDir(req, repo), ["ls-tree", "-r", "--name-only", hash]);
          const all = out.split("\n").filter(Boolean);
          req.reply("files", { repo, hash, files: all.slice(0, MAX_FILES), truncated: all.length > MAX_FILES });
        },
      },
    };
  },
});
