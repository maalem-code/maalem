import { expect, test } from "bun:test";
import { toolImages } from "./tool-images.js";

test("returns the images of one tool call, once each", () => {
  const image = { type: "content", content: { type: "image", data: "aGk=", mimeType: "image/png" } };
  const ev = (seq: number, toolCallId: string, content: unknown[]) => ({ seq, ts: 0, kind: "update", data: { toolCallId, content } });
  const events = [ev(1, "a", [image]), ev(2, "a", [image, { type: "content", content: { type: "text", text: "x" } }]), ev(3, "b", [image])];
  expect(toolImages(events as never, "a")).toEqual([{ mime: "image/png", data: "aGk=" }]);
  expect(toolImages(events as never, "c")).toEqual([]);
});
