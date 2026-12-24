import { defineExtension, type DaemonExtension, type ExtRequest } from "@maalem/ext-api";
import { z } from "zod";
import type { ForgeAdapter } from "./model.js";

const Repo = z.object({ repo: z.string().max(100) });
const Num = Repo.extend({ number: z.number().int().min(1).max(10_000_000) });
const Body = z.string().trim().min(1).max(20_000);
const ListReq = Repo.extend({ state: z.enum(["open", "closed", "all"]).default("open"), count: z.boolean().optional() });
const CommentReq = Num.extend({ body: Body });
const InlineReq = Num.extend({ body: Body, path: z.string().min(1).max(1000), line: z.number().int().min(1).max(1_000_000), side: z.enum(["old", "new"]).default("new") });
const ReviewReq = Num.extend({ verdict: z.enum(["approve", "request_changes", "comment"]), body: z.string().trim().max(20_000).default("") });
const MergeReq = Num.extend({ method: z.enum(["merge", "squash", "rebase"]) });

const MAX_DIFF = 1_500_000;

/** Everything we post goes out under the account of the machine; say who actually wrote it. */
export const signed = (body: string, req: ExtRequest) => `${body}\n\n<sub>Posted from Maalem by ${req.user.name}</sub>`;

function repoDir(req: ExtRequest, id: string): string {
  const r = req.repos().find((x) => x.id === id);
  if (!r) throw new Error("unknown repository");
  return r.path;
}

/**
 * Builds an extension that serves the pull request panel for one forge.
 *
 * Reading is open to every signed-in user. Commenting and reviewing are open to members too, but are signed with
 * their name since the forge sees only the machine's account. Merging and closing are admin-only: they cannot be undone
 * from here and they act with the machine's credentials.
 */
export function createForgeExtension(opts: { id: string; name: string; version: string; description: string; adapter: ForgeAdapter }): DaemonExtension {
  const { adapter } = opts;
  const admin = (req: ExtRequest, what: string) => {
    if (req.user.role !== "admin") throw new Error(`only an admin can ${what}`);
  };
  return defineExtension({
    id: opts.id,
    name: opts.name,
    version: opts.version,
    description: opts.description,
    activate(ctx) {
      return {
        settings: [{ key: `${opts.id}.pollSeconds`, label: `Rafraîchissement de ${opts.name}`, description: "Intervalle, en secondes, entre deux lectures de la liste et de la demande ouverte quand l'onglet est visible (attention aux limites de débit de l'API).", category: opts.name, scopes: ["application", "user"], type: "number", default: 30, min: 10, max: 600 }],
        handlers: {
          async list(data, req) {
            const { repo, state, count } = ListReq.parse(data);
            const av = await adapter.available();
            if (!av.ok) return req.reply("unavailable", { repo, reason: av.reason });
            const dir = repoDir(req, repo);
            // `count`: only to say how many there are in another repository, which may not be on this forge at all: no error to show for it
            const prs = await adapter.list(dir, state).catch((e) => { if (count) return undefined; throw e; });
            if (!prs) return;
            req.reply("list", { repo, state, prs, capabilities: adapter.capabilities, canAdmin: req.user.role === "admin" });
          },
          async detail(data, req) {
            const { repo, number } = Num.parse(data);
            req.reply("detail", { repo, pr: await adapter.detail(repoDir(req, repo), number) });
          },
          async diff(data, req) {
            const { repo, number } = Num.parse(data);
            const text = await adapter.diff(repoDir(req, repo), number);
            req.reply("diff", { repo, number, text: text.slice(0, MAX_DIFF), truncated: text.length > MAX_DIFF });
          },
          async comment(data, req) {
            const { repo, number, body } = CommentReq.parse(data);
            await adapter.comment(repoDir(req, repo), number, signed(body, req));
            req.reply("done", { repo, number, action: "comment" });
          },
          async inline(data, req) {
            const { repo, number, body, path, line, side } = InlineReq.parse(data);
            await adapter.inline(repoDir(req, repo), number, { path, line, side, body: signed(body, req) });
            req.reply("done", { repo, number, action: "inline" });
          },
          async review(data, req) {
            const { repo, number, verdict, body } = ReviewReq.parse(data);
            if (verdict === "request_changes" && !adapter.capabilities.requestChanges) throw new Error("this forge has no \"request changes\": leave a comment");
            if (verdict !== "approve" && !body) throw new Error("a comment is required");
            await adapter.review(repoDir(req, repo), number, { verdict, body: body ? signed(body, req) : "" });
            req.reply("done", { repo, number, action: verdict });
          },
          async merge(data, req) {
            admin(req, "merge a pull request");
            const { repo, number, method } = MergeReq.parse(data);
            if (!adapter.capabilities.mergeMethods.includes(method)) throw new Error(`merge method "${method}" is not available`);
            const dir = repoDir(req, repo);
            // a pull request made from a Maalem session goes through the same checks gate and audit as the Delivery view
            const delivery = req.delivery(repo, (await adapter.detail(dir, number)).head);
            delivery.check();
            await adapter.merge(dir, number, method);
            delivery.record("merge", `#${number} (${method})`);
            ctx.log(`${req.user.name} merged #${number} (${method}) in ${repo}`);
            req.reply("done", { repo, number, action: "merge" });
          },
          async close(data, req) {
            admin(req, "close a pull request");
            const { repo, number } = Num.parse(data);
            const dir = repoDir(req, repo);
            const delivery = req.delivery(repo, (await adapter.detail(dir, number)).head);
            await adapter.close(dir, number);
            delivery.record("close", `#${number}`);
            ctx.log(`${req.user.name} closed #${number} in ${repo}`);
            req.reply("done", { repo, number, action: "close" });
          },
        },
      };
    },
  });
}
