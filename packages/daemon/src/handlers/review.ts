import { randomUUID } from "node:crypto";
import { can } from "../auth.js";
import { formatReview } from "../review.js";
import type { Handlers } from "./types.js";

/** Review comments on a session's diff, and sending them to the agent. */
export const reviewHandlers: Handlers<"comment_add" | "comment_delete" | "comment_status" | "review_send"> = {
  comment_add(m, { app, me, s }) {
    app.store.insertComment({
      id: randomUUID(), session: s.id, path: m.path, side: m.side, line: m.line, lineText: m.lineText,
      text: m.text, status: "open", createdAt: Date.now(), author: me.id,
    });
    app.pushComments(s.id);
    s.note("review_comment", { path: m.path, line: m.line, side: m.side, text: m.text.slice(0, 500), by: me.id });
  },
  comment_delete(m, { app, me, s }) {
    const c = app.store.listComments(s.id).find((x) => x.id === m.id);
    if (c && !can.deleteComment(me, c.author)) throw new Error("only the author of a comment (or an admin) can delete it");
    app.store.deleteComment(s.id, m.id);
    app.pushComments(s.id);
    s.note("review_comment_deleted", { path: c?.path, line: c?.line, by: me.id });
  },
  comment_status(m, { app, s }) {
    app.store.setCommentStatus(s.id, [m.id], m.status);
    app.pushComments(s.id);
  },
  review_send(m, { app, me, s, fail }) {
    const open = app.store.listComments(s.id).filter((c) => c.status === "open");
    if (!open.length && !m.general?.trim()) throw new Error("no open review comment to send");
    if (s.state === "working" || s.state === "waiting-approval") throw new Error("the agent is busy: send the review when the turn ends");
    const ids = open.map((c) => c.id);
    // Comments only become "sent" once the agent really accepted the prompt.
    s.prompt(formatReview(open, m.general), () => {
      app.store.setCommentStatus(s.id, ids, "sent");
      app.pushComments(s.id);
    }, me.id).catch(fail);
  },
};
