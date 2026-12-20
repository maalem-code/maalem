import type { Handlers } from "./types.js";

/** Review comments on a session's diff, and sending them to the agent: the rules are in `review-service.ts`. */
export const reviewHandlers: Handlers<"comment_add" | "comment_delete" | "comment_status" | "review_send" | "review_start"> = {
  comment_add: (m, { app, me, s }) => app.review.add(s, me, m),
  comment_delete: (m, { app, me, s }) => app.review.remove(s, me, m.id),
  comment_status: (m, { app, me, s }) => app.review.setStatus(s, me, m.id, m.status),
  async review_start(m, { app, me, s }) {
    await app.review.startReview(s, me, { agent: m.agent, model: m.model });
  },
  review_send(m, { app, me, s, fail }) {
    app.review.send(s, me, m.general).catch(fail);
  },
};
