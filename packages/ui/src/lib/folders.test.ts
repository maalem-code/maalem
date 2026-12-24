import { describe, expect, it } from "vitest";
import { byOrder, moved, reordered } from "./folders";

const list = ["a", "b", "c"].map((id) => ({ id }));
describe("folder order", () => {
  it("keeps the place of the folders that are not on screen", () => {
    expect(reordered(["c", "a", "b"], ["a", "b"], "b", -1)).toEqual(["c", "b", "a"]);
    expect(reordered([], ["a", "b"], "b", -1)).toEqual(["b", "a"]);
    expect(reordered(["c"], ["a", "b"], "a", 1)).toEqual(["c", "b", "a"]);
  });
  it("puts the ones placed by hand first and keeps the others after, new ones included", () => {
    expect(byOrder(list, []).map((x) => x.id)).toEqual(["a", "b", "c"]);
    expect(byOrder(list, ["c", "gone"]).map((x) => x.id)).toEqual(["c", "a", "b"]);
  });
  it("moves one step and stops at the ends", () => {
    expect(moved(["a", "b", "c"], "c", -1)).toEqual(["a", "c", "b"]);
    expect(moved(["a", "b", "c"], "a", -1)).toEqual(["a", "b", "c"]);
    expect(moved(["a", "b", "c"], "x", 1)).toEqual(["a", "b", "c"]);
  });
});
