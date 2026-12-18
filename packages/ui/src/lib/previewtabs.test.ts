import { describe, expect, it } from "vitest";
import { enabledPreviewKeys } from "./previewtabs";

const ALL = ["services", "web", "api", "ext:android:android"];
describe("enabledPreviewKeys", () => {
  it("shows everything when nothing is set", () => {
    expect(enabledPreviewKeys("", ALL)).toEqual(ALL);
    expect(enabledPreviewKeys(undefined, ALL)).toEqual(ALL);
  });
  it("keeps the listed ones, in the usual order", () => {
    expect(enabledPreviewKeys("ext:android:android, web", ALL)).toEqual(["web", "ext:android:android"]);
  });
  it("never hides everything", () => {
    expect(enabledPreviewKeys("gone", ALL)).toEqual(ALL);
  });
});
