import { describe, expect, test } from "vitest";
import { tailStart } from "./transcripttail";

const u = { kind: "item", item: { kind: "user" } };
const a = { kind: "item", item: { kind: "agent" } };
const t = { kind: "tools" };

describe("tailStart", () => {
  const blocks = [u, a, t, u, a, u, t, a, u, a];
  test("shows everything when the session is short", () => {
    expect(tailStart(blocks, 4)).toEqual({ start: 0, hiddenTurns: 0 });
    expect(tailStart(blocks, 10)).toEqual({ start: 0, hiddenTurns: 0 });
  });
  test("starts at the Nth user message from the end", () => {
    expect(tailStart(blocks, 2)).toEqual({ start: 5, hiddenTurns: 2 });
    expect(tailStart(blocks, 1)).toEqual({ start: 8, hiddenTurns: 3 });
  });
  test("no user message at all: nothing is hidden", () => {
    expect(tailStart([a, t, a], 1)).toEqual({ start: 0, hiddenTurns: 0 });
  });
});
