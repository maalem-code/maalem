import type { ClientMessage, ReviewComment, ReviewScope } from "@maalem/protocol";
import { computed, ref, type Ref } from "vue";

/** Review comments of the selected session. They live in the daemon (SQLite): shared by every client and kept across restarts. */
export function createReview(d: { send: (m: ClientMessage) => void; selectedId: Ref<string | null> }) {
  const { send, selectedId } = d;
  const comments = ref<Record<string, ReviewComment[]>>({});
  const sessionComments = computed(() => comments.value[selectedId.value ?? ""] ?? []);
  const openComments = computed(() => sessionComments.value.filter((c) => c.status === "open"));
  const proposedComments = computed(() => sessionComments.value.filter((c) => c.status === "proposed"));
  const onSelected = (m: (session: string) => ClientMessage) => {
    if (selectedId.value) send(m(selectedId.value));
  };
  const addComment = (c: { path: string; side: "old" | "new"; line: number; lineText: string; text: string }) => onSelected((session) => ({ t: "comment_add", session, ...c }));
  const removeComment = (id: string) => onSelected((session) => ({ t: "comment_delete", session, id }));
  const setCommentStatus = (id: string, status: "open" | "resolved") => onSelected((session) => ({ t: "comment_status", session, id, status }));
  /** Another agent reads this session's diff and proposes review comments; a person accepts or dismisses each one. */
  const startReview = (agent?: string, model?: string) => onSelected((session) => ({ t: "review_start", session, agent: agent || undefined, model: model || undefined }));
  /** The daemon builds the prompt from the stored open comments and marks them "sent" once the agent accepts it. */
  const sendReview = (general: string) => onSelected((session) => ({ t: "review_send", session, general: general.trim() || undefined }));
  /** The server's `comments` message for a session. */
  const setComments = (session: string, list: ReviewComment[]) => {
    comments.value[session] = list;
  };
  /** What the Review view shows, per session; `seq` is the turn's log entry (none: the last one). */
  const scopes = ref<Record<string, { scope: ReviewScope; seq?: number }>>({});
  const reviewScope = computed(() => scopes.value[selectedId.value ?? ""] ?? { scope: "pending" as ReviewScope, seq: undefined });
  const setReviewScope = (s: { scope: ReviewScope; seq?: number }) => {
    if (selectedId.value) scopes.value[selectedId.value] = s;
  };
  return { reviewScope, setReviewScope, comments, sessionComments, openComments, proposedComments, addComment, removeComment, setCommentStatus, startReview, sendReview, setComments };
}
