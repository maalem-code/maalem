import { randomUUID } from "node:crypto";
import { can } from "../auth.js";
import { DEFAULT_AGENT } from "../builtin.js";
import { formatReview, formatReviewerPrompt } from "../review.js";
import { Session } from "../session.js";
import type { Handlers } from "./types.js";

/** Review comments on a session's diff, and sending them to the agent. */
export const reviewHandlers: Handlers<"comment_add" | "comment_delete" | "comment_status" | "review_send" | "review_start"> = {
  comment_add(m, { app, me, s }) {
    app.store.comments.insertComment({
      id: randomUUID(), session: s.id, path: m.path, side: m.side, line: m.line, lineText: m.lineText,
      text: m.text, status: "open", createdAt: Date.now(), author: me.id,
    });
    app.pushComments(s.id);
    s.note("review_comment", { path: m.path, line: m.line, side: m.side, text: m.text.slice(0, 500), by: me.id });
  },
  comment_delete(m, { app, me, s }) {
    const c = app.store.comments.listComments(s.id).find((x) => x.id === m.id);
    if (c && !c.author?.startsWith("agent:") && !can.deleteComment(me, c.author)) throw new Error("only the author of a comment (or an admin) can delete it");
    app.store.comments.deleteComment(s.id, m.id);
    app.pushComments(s.id);
    s.note("review_comment_deleted", { path: c?.path, line: c?.line, by: me.id });
  },
  comment_status(m, { app, me, s }) {
    const c = app.store.comments.listComments(s.id).find((x) => x.id === m.id);
    if (!c) throw new Error("unknown comment");
    app.store.comments.setCommentStatus(s.id, [m.id], m.status);
    app.pushComments(s.id);
    s.note("review_comment_status", { path: c.path, line: c.line, from: c.status, status: m.status, by: me.id, ...(c.author?.startsWith("agent:") ? { proposed: true } : {}) });
  },
  async review_start(m, { app, me, s }) {
    if (s.reviewOf) throw new Error("a reviewer session cannot be reviewed");
    if (s.state === "working" || s.state === "waiting-approval") throw new Error("the agent is busy: ask for a review when the turn ends");
    const agent = m.agent ?? DEFAULT_AGENT;
    const provider = app.extHost.provider(agent);
    if (!provider) throw new Error(`unknown agent "${agent}" (is its extension enabled?)`);
    const av = await provider.availability?.();
    if (av && !av.ok) throw new Error(`${provider.label} is not available: ${av.reason}`);
    const parts = await s.diff();
    if (!parts.some((p) => p.diff.trim())) throw new Error("there is nothing to review yet: the session has no change");
    const repos = app.store.workspaces.listRepos().filter((r) => s.mounts.some((x) => x.repoId === r.id));
    const reviewer = await Session.create(repos, app.store, app.sessionServices, s.taskId, me.id, s.workspaceId, agent, undefined, s.id);
    reviewer.setTitle(`Relecture : ${s.title}`.slice(0, 80), "review");
    app.track(reviewer);
    s.note("review_requested", { by: me.id, reviewer: reviewer.id, agent });
    app.broadcast({ t: "sessions", list: app.listSessions() });
    app.broadcast({ t: "events", session: reviewer.id, list: [...reviewer.events], replay: true });
    if (reviewer.state !== "idle") return;
    if (m.model) await reviewer.setConfigOption("model", m.model).catch((e) => reviewer.note("error", { message: `could not select the model "${m.model}": ${e instanceof Error ? e.message : String(e)}` }));
    await reviewer.prompt(formatReviewerPrompt(parts, s.title), undefined, me.id);
  },
  review_send(m, { app, me, s, fail }) {
    const open = app.store.comments.listComments(s.id).filter((c) => c.status === "open");
    if (!open.length && !m.general?.trim()) throw new Error("no open review comment to send");
    if (s.state === "working" || s.state === "waiting-approval") throw new Error("the agent is busy: send the review when the turn ends");
    const ids = open.map((c) => c.id);
    // Comments only become "sent" once the agent really accepted the prompt.
    s.prompt(formatReview(open, m.general), () => {
      app.store.comments.setCommentStatus(s.id, ids, "sent");
      app.pushComments(s.id);
    }, me.id).catch(fail);
  },
};
