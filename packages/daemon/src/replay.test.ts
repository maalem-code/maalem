import { describe, expect, test } from "bun:test";
import type { SessionEvent } from "@maalem/protocol";
import { earlierBatches, replayBatches } from "./replay.js";

const ev = (seq: number, data: unknown = {}, kind = "update"): SessionEvent => ({ seq, ts: seq, kind, data }) as SessionEvent;
const commands = (seq: number) => ev(seq, { update: { sessionUpdate: "available_commands_update", availableCommands: [] } });
const seqs = (batches: { list: SessionEvent[] }[]) => batches.map((b) => b.list.map((e) => e.seq));

describe("replayBatches", () => {
  test("cuts by size, in order, and says how many events follow", () => {
    const log = [1, 2, 3, 4, 5].map((n) => ev(n, { text: "x".repeat(100) }));
    const out = replayBatches(log, 0, { max: 400 });
    expect(seqs(out)).toEqual([[1, 2], [3, 4], [5]]);
    expect(out.map((b) => b.left)).toEqual([3, 1, 0]);
  });
  test("only sends what comes after the cursor, and nothing when there is nothing", () => {
    const log = [ev(1), ev(2), ev(3)];
    expect(seqs(replayBatches(log, 2))).toEqual([[3]]);
    expect(replayBatches(log, 3)).toEqual([]);
  });
  test("an event larger than a batch goes alone", () => {
    const out = replayBatches([ev(1), ev(2, { text: "x".repeat(500) }), ev(3)], 0, { max: 100 });
    expect(seqs(out)).toEqual([[1], [2], [3]]);
  });
  test("keeps only the latest list of commands", () => {
    expect(seqs(replayBatches([commands(1), ev(2), commands(3), ev(4)], 0))).toEqual([[2, 3, 4]]);
  });
});

const prompt = (seq: number) => ev(seq, { text: "do it" }, "user_prompt");
const call = (seq: number) => ev(seq, { update: { sessionUpdate: "tool_call" } });
const answer = (seq: number, size = 1000) => ev(seq, { update: { sessionUpdate: "agent_message_chunk", content: { text: "x".repeat(size) } } });
const flat = (batches: { list: SessionEvent[] }[]) => seqs(batches).flat();

describe("a first load", () => {
  const log = [prompt(1), answer(2), prompt(3), answer(4), call(5), answer(6), prompt(7), answer(8)];

  test("leaves out the older conversation, keeps the rest of the log, and says from where it is whole", () => {
    const out = replayBatches(log, 0, { recent: 4000 });
    expect(flat(out)).toEqual([1, 3, 4, 5, 6, 7, 8]);
    expect(out[0]!.from).toBe(3);
    expect(flat(earlierBatches(log, out[0]!.from!))).toEqual([2]);
  });
  test("cuts inside a turn that weighs more than the budget, at a tool call", () => {
    const long = [prompt(1), answer(2, 5000), call(3), answer(4), call(5), answer(6)];
    const out = replayBatches(long, 0, { recent: 2500 });
    expect(out[0]!.from).toBe(3);
    expect(flat(out)).toEqual([1, 3, 4, 5, 6]);
  });
  test("sends a short session whole, and a catch up too", () => {
    expect(replayBatches(log, 0, { recent: 100_000 })[0]!.from).toBeUndefined();
    const after = replayBatches(log, 1, { recent: 100 });
    expect(flat(after)).toEqual([2, 3, 4, 5, 6, 7, 8]);
    expect(after[0]!.from).toBeUndefined();
  });
});
