import { describe, expect, test } from "bun:test";
import type { SessionEvent } from "@maalem/protocol";
import { replayBatches } from "./replay.js";

const ev = (seq: number, data: unknown = {}, kind = "update"): SessionEvent => ({ seq, ts: seq, kind, data }) as SessionEvent;
const commands = (seq: number) => ev(seq, { update: { sessionUpdate: "available_commands_update", availableCommands: [] } });
const seqs = (batches: { list: SessionEvent[] }[]) => batches.map((b) => b.list.map((e) => e.seq));

describe("replayBatches", () => {
  test("cuts by size, in order, and says how many events follow", () => {
    const log = [1, 2, 3, 4, 5].map((n) => ev(n, { text: "x".repeat(100) }));
    const out = replayBatches(log, 0, 400);
    expect(seqs(out)).toEqual([[1, 2], [3, 4], [5]]);
    expect(out.map((b) => b.left)).toEqual([3, 1, 0]);
  });
  test("only sends what comes after the cursor, and nothing when there is nothing", () => {
    const log = [ev(1), ev(2), ev(3)];
    expect(seqs(replayBatches(log, 2))).toEqual([[3]]);
    expect(replayBatches(log, 3)).toEqual([]);
  });
  test("an event larger than a batch goes alone", () => {
    const out = replayBatches([ev(1), ev(2, { text: "x".repeat(500) }), ev(3)], 0, 100);
    expect(seqs(out)).toEqual([[1], [2], [3]]);
  });
  test("keeps only the latest list of commands", () => {
    expect(seqs(replayBatches([commands(1), ev(2), commands(3), ev(4)], 0))).toEqual([[2, 3, 4]]);
  });
});
