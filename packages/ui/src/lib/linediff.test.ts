import { describe, expect, it } from "vitest";
import { lineDiff } from "./linediff";

const show = (a: string, b: string) => lineDiff(a, b).map((r) => ({ ctx: " ", add: "+", del: "-" })[r.type] + r.text);

describe("lineDiff", () => {
  it("is all context when equal", () => expect(show("a\nb", "a\nb")).toEqual([" a", " b"]));
  it("shows a replaced line", () => expect(show("a\nb\nc", "a\nB\nc")).toEqual([" a", "-b", "+B", " c"]));
  it("handles insertions and deletions in the middle", () => {
    expect(show("a\nb\nc\nd", "a\nc\nx\nd")).toEqual([" a", "-b", " c", "+x", " d"]);
  });
  it("handles empty sides", () => {
    expect(show("", "a\nb")).toEqual(["+a", "+b"]);
    expect(show("a", "")).toEqual(["-a"]);
    expect(show("", "")).toEqual([]);
  });
  it("keeps repeated lines straight", () => expect(show("x\nx\ny", "x\ny")).toEqual([" x", "-x", " y"]));
});
