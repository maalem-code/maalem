import { describe, expect, test } from "vitest";

describe("interruptedNote", () => {
  test("a daemon stop is a warning with a way to continue, anything else stays an error", async () => {
    const { interruptedNote } = await import("./transcript");
    const a = interruptedNote("k", "daemon shutdown during a turn");
    expect(a.tone).toBe("warn");
    expect(a.action).toBe("continue");
    expect(a.text).not.toContain("daemon shutdown");
    const b = interruptedNote("k", "boom");
    expect(b.tone).toBe("error");
    expect(b.action).toBeUndefined();
  });
});
