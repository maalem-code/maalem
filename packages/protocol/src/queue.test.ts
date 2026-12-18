import { describe, expect, test } from "bun:test";
import { foldPromptQueue } from "./queue.js";

const ev = (kind: string, data: unknown, ts = 1) => ({ kind, ts, data });
const q = (id: string, extra: object = {}) => ev("prompt_queued", { id, text: `t-${id}`, by: "u1", ...extra });

describe("foldPromptQueue", () => {
  test("queued prompts keep their order and author", () => {
    const f = foldPromptQueue([q("a"), q("b")]);
    expect(f.map((x) => x.id)).toEqual(["a", "b"]);
    expect(f[0]!.by).toBe("u1");
  });
  test("a dequeued prompt (sent or cancelled) leaves the queue", () => {
    expect(foldPromptQueue([q("a"), q("b"), ev("prompt_dequeued", { id: "a", reason: "sent" })]).map((x) => x.id)).toEqual(["b"]);
  });
  test("moving a prompt reorders, clamped to the ends", () => {
    const base = [q("a"), q("b"), q("c")];
    expect(foldPromptQueue([...base, ev("prompt_queue_moved", { id: "c", to: 0 })]).map((x) => x.id)).toEqual(["c", "a", "b"]);
    expect(foldPromptQueue([...base, ev("prompt_queue_moved", { id: "a", to: 99 })]).map((x) => x.id)).toEqual(["b", "c", "a"]);
  });
  test("a prompt put back at the front (delivery failed) goes first", () => {
    expect(foldPromptQueue([q("a"), q("b", { front: true })]).map((x) => x.id)).toEqual(["b", "a"]);
  });
  test("duplicates and unknown ids are ignored; unrelated events too", () => {
    expect(foldPromptQueue([q("a"), q("a"), ev("prompt_dequeued", { id: "zz" }), ev("update", {})]).map((x) => x.id)).toEqual(["a"]);
  });
});
