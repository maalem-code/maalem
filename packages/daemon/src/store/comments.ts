import type { CommentStatus, ReviewComment } from "@maalem/protocol";
import { Repo, toParams } from "./shared.js";

/** Review comments of a session. */
export class CommentRepo extends Repo {
  insertComment(c: ReviewComment): void {
    this.db
      .query(
        `INSERT INTO comments (id, session_id, path, side, line, line_text, text, status, created_at, sent_at, author)
         VALUES ($id, $session, $path, $side, $line, $lineText, $text, $status, $createdAt, $sentAt, $author)`,
      )
      .run(toParams({ sentAt: null, author: null, ...c }));
  }

  listComments(sessionId: string): ReviewComment[] {
    const rows = this.db.query("SELECT * FROM comments WHERE session_id = $s ORDER BY created_at, rowid").all({ $s: sessionId }) as {
      id: string; session_id: string; path: string; side: "old" | "new"; line: number; line_text: string; text: string;
      status: CommentStatus; created_at: number; sent_at: number | null; author: string | null;
    }[];
    return rows.map((r) => ({
      id: r.id, session: r.session_id, path: r.path, side: r.side, line: r.line, lineText: r.line_text, text: r.text,
      status: r.status, createdAt: r.created_at, ...(r.sent_at != null ? { sentAt: r.sent_at } : {}), ...(r.author ? { author: r.author } : {}),
    }));
  }

  /** Scoped to the session: an id from another session can never be touched. */
  setCommentStatus(sessionId: string, ids: string[], status: CommentStatus): number {
    let n = 0;
    this.db.transaction(() => {
      for (const id of ids) {
        const sentAt = status === "sent" ? Date.now() : null;
        n += this.db
          .query("UPDATE comments SET status = $status, sent_at = COALESCE($sentAt, sent_at) WHERE id = $id AND session_id = $s")
          .run({ $status: status, $sentAt: sentAt, $id: id, $s: sessionId }).changes;
      }
    })();
    return n;
  }

  deleteComment(sessionId: string, id: string): void {
    this.db.query("DELETE FROM comments WHERE id = $id AND session_id = $s").run({ $id: id, $s: sessionId });
  }
}
