import { expect, test } from "vitest";
import { imageCalls, viewableFiles } from "./artifacts";

test("keeps the files that can be looked at", () => {
  expect(viewableFiles({ "src/a.ts": "M", "out/shot.PNG": "A", "doc/r.md": "M" })).toEqual([{ path: "doc/r.md", image: false }, { path: "out/shot.PNG", image: true }]);
});
test("finds the calls with pictures, inside subagents too", () => {
  const tool = (id: string, images: number, children: unknown[] = []) => ({ kind: "tool", id, title: id, images, children });
  expect(imageCalls([tool("a", 0, [tool("b", 1)]), tool("c", 2)] as never).map((c) => c.id)).toEqual(["b", "c"]);
});
