import { describe, expect, test } from "vitest";
import { ref } from "vue";
import type { ClientMessage, ReviewComment } from "@maalem/protocol";
import { createReview } from "./review";

const c = (id: string, status: ReviewComment["status"]) => ({ id, status }) as unknown as ReviewComment;

describe("review slice", () => {
  test("sends nothing without a selected session, and addresses the selected one otherwise", () => {
    const sent: ClientMessage[] = [];
    const selectedId = ref<string | null>(null);
    const r = createReview({ send: (m) => sent.push(m), selectedId });
    r.removeComment("x");
    r.sendReview(" hi ");
    expect(sent).toEqual([]);
    selectedId.value = "s1";
    r.removeComment("x");
    r.sendReview("  ");
    r.startReview("", "");
    expect(sent).toEqual([
      { t: "comment_delete", session: "s1", id: "x" },
      { t: "review_send", session: "s1", general: undefined },
      { t: "review_start", session: "s1", agent: undefined, model: undefined },
    ]);
  });
  test("comments follow the selection and split by status", () => {
    const selectedId = ref<string | null>("a");
    const r = createReview({ send: () => {}, selectedId });
    r.setComments("a", [c("1", "open"), c("2", "proposed"), c("3", "resolved")]);
    r.setComments("b", [c("4", "open")]);
    expect(r.openComments.value.map((x) => x.id)).toEqual(["1"]);
    expect(r.proposedComments.value.map((x) => x.id)).toEqual(["2"]);
    selectedId.value = "b";
    expect(r.sessionComments.value.map((x) => x.id)).toEqual(["4"]);
  });
});
