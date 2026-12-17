import { defineExtension, type DaemonContext, type DaemonExtension, type ExtRequest } from "@maalem/ext-api";
import { z } from "zod";
import type { ForgeAdapter } from "./model.js";

const Repo = z.object({ repo: z.string().max(100) });
const Num = Repo.extend({ number: z.number().int().min(1).max(10_000_000) });
const Body = z.string().trim().min(1).max(20_000);
const ListReq = Repo.extend({ state: z.enum(["open", "closed", "all"]).default("open") });
const CommentReq = Num.extend({ body: Body });
const InlineReq = Num.extend({ body: Body, path: z.string().min(1).max(1000), line: z.number().int().min(1).max(1_000_000), side: z.enum(["old", "new"]).default("new") });
const ReviewReq = Num.extend({ verdict: z.enum(["approve", "request_changes", "comment"]), body: z.string().trim().max(20_000).default("") });
const MergeReq = Num.extend({ method: z.enum(["merge", "squash", "rebase"]) });

const MAX_DIFF = 1_500_000;

/** Everything we post goes out under the account of the machine; say who actually wrote it. */
export const signed = (body: string, req: ExtRequest) => `${body}\n\n<sub>Posté depuis Maalem par ${req.user.name}</sub>`;

function repoDir(ctx: DaemonContext, id: string): string {
  const r = ctx.repos().find((x) => x.id === id);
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
    if (req.user.role !== "admin") throw new Error(`seul un admin peut ${what}`);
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
            const { repo, state } = ListReq.parse(data);
            const av = await adapter.available();
            if (!av.ok) return req.reply("unavailable", { repo, reason: av.reason });
            const prs = await adapter.list(repoDir(ctx, repo), state);
            req.reply("list", { repo, state, prs, capabilities: adapter.capabilities, canAdmin: req.user.role === "admin" });
          },
          async detail(data, req) {
            const { repo, number } = Num.parse(data);
            req.reply("detail", { repo, pr: await adapter.detail(repoDir(ctx, repo), number) });
          },
          async diff(data, req) {
            const { repo, number } = Num.parse(data);
            const text = await adapter.diff(repoDir(ctx, repo), number);
            req.reply("diff", { repo, number, text: text.slice(0, MAX_DIFF), truncated: text.length > MAX_DIFF });
          },
          async comment(data, req) {
            const { repo, number, body } = CommentReq.parse(data);
            await adapter.comment(repoDir(ctx, repo), number, signed(body, req));
            req.reply("done", { repo, number, action: "comment" });
          },
          async inline(data, req) {
            const { repo, number, body, path, line, side } = InlineReq.parse(data);
            await adapter.inline(repoDir(ctx, repo), number, { path, line, side, body: signed(body, req) });
            req.reply("done", { repo, number, action: "inline" });
          },
          async review(data, req) {
            const { repo, number, verdict, body } = ReviewReq.parse(data);
            if (verdict === "request_changes" && !adapter.capabilities.requestChanges) throw new Error("ce forge n'a pas de « demander des modifications » : commentez");
            if (verdict !== "approve" && !body) throw new Error("un commentaire est nécessaire");
            await adapter.review(repoDir(ctx, repo), number, { verdict, body: body ? signed(body, req) : "" });
            req.reply("done", { repo, number, action: verdict });
          },
          async merge(data, req) {
            admin(req, "fusionner");
            const { repo, number, method } = MergeReq.parse(data);
            if (!adapter.capabilities.mergeMethods.includes(method)) throw new Error(`méthode « ${method} » non disponible`);
            await adapter.merge(repoDir(ctx, repo), number, method);
            ctx.log(`${req.user.name} merged #${number} (${method}) in ${repo}`);
            req.reply("done", { repo, number, action: "merge" });
          },
          async close(data, req) {
            admin(req, "fermer");
            const { repo, number } = Num.parse(data);
            await adapter.close(repoDir(ctx, repo), number);
            ctx.log(`${req.user.name} closed #${number} in ${repo}`);
            req.reply("done", { repo, number, action: "close" });
          },
        },
      };
    },
  });
}
