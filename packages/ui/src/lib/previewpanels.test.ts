import { describe, expect, test } from "vitest";
import { usefulPreviewKeys } from "./previewpanels";

const keys = ["services", "web", "artifacts", "ext:terminal:terminal"];

describe("useful preview panels", () => {
  test("hides idle ones and empty artifacts", () => {
    expect(usefulPreviewKeys(keys, { hidden: ["services", "web"], shown: [] }, () => false)).toEqual(["ext:terminal:terminal"]);
  });
  test("keeps what the agent asked for", () => {
    expect(usefulPreviewKeys(keys, { hidden: ["services"], shown: ["artifacts", "web"] }, () => false)).toEqual(["web", "artifacts", "ext:terminal:terminal"]);
  });
  test("shows everything else until the daemon answers", () => {
    expect(usefulPreviewKeys(keys, undefined, () => true)).toEqual(keys);
  });
});
