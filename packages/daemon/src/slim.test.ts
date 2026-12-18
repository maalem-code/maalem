import { describe, expect, test } from "bun:test";
import { slimEvent, slimValue } from "./slim.js";

describe("slimEvent", () => {
  const png = "iVBORw0KGgo".repeat(5000); // 55 KB of base64
  test("blanks big base64 strings, wherever they are, and nothing else", () => {
    const ev = { seq: 1, data: { toolCallId: "t", content: [{ type: "content", content: { type: "image", data: png } }], rawOutput: png } };
    const out = slimEvent(ev);
    expect(out.data.content[0]!.content.data).toBe("");
    expect((out.data as { rawOutput: string }).rawOutput).toBe("");
    expect(out.data.toolCallId).toBe("t");
    expect(ev.data.rawOutput).toBe(png); // the stored event is untouched
  });
  test("keeps long text (tool output is displayed) and short base64", () => {
    const text = "line of output with spaces and punctuation!\n".repeat(2000);
    const ev = { seq: 1, data: { content: [{ content: { text } }], small: "iVBORw0KGgo" } };
    expect(slimEvent(ev)).toBe(ev);
    expect(slimValue(text)).toBe(text);
  });
});
