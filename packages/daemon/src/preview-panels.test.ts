import { describe, expect, test } from "bun:test";
import type { SessionEvent } from "@maalem/protocol";
import { Coordinator } from "./coordination.js";
import { previewState } from "./preview-panels.js";

const ev = (panel: string, action: "show" | "hide", url?: string) => ({ kind: "preview", data: { panel, action, ...(url ? { url } : {}) } }) as unknown as SessionEvent;

describe("preview panels", () => {
  const nothing = new Map([["ext:vm:vm", false], ["ext:android:android", true]]);

  test("hides what has nothing to show", () => {
    expect(previewState([], false, nothing).hidden.sort()).toEqual(["api", "ext:vm:vm", "services", "web"]);
    expect(previewState([], true, nothing).hidden).toEqual(["ext:vm:vm"]);
  });

  test("the agent's latest word wins", () => {
    const s = previewState([ev("web", "show", "http://127.0.0.1:1/"), ev("ext:android:android", "hide"), ev("web", "show", "http://127.0.0.1:2/")], false, nothing);
    expect(s.shown).toEqual(["web"]);
    expect(s.web).toBe("http://127.0.0.1:2/");
    expect(s.hidden).toContain("ext:android:android");
    expect(s.hidden).not.toContain("web");
    expect(previewState([ev("web", "show"), ev("web", "hide")], true, nothing)).toMatchObject({ shown: [], hidden: expect.arrayContaining(["web"]) });
  });
});

describe("the agent's preview tool", () => {
  const notes: unknown[] = [];
  const session = { id: "s", note: (kind: string, data: unknown) => notes.push({ kind, data }) };
  const tools = new Coordinator({ session: () => session, baseUrl: "http://127.0.0.1:4317" } as never);
  const call = (args: Record<string, unknown>) => tools.call("s", "preview", args);

  test("records what to show", async () => {
    await call({ panel: "web", url: "http://localhost:3000/" });
    expect(notes.at(-1)).toEqual({ kind: "preview", data: { panel: "web", action: "show", url: "http://localhost:3000/" } });
    await call({ panel: "qemu", action: "hide" });
    expect(notes.at(-1)).toEqual({ kind: "preview", data: { panel: "ext:vm:vm", action: "hide" } });
  });

  test("only takes local addresses, never Maalem's, and known panels", async () => {
    for (const url of ["https://example.com/", "http://127.0.0.1:4317/", "file:///etc/passwd"]) await expect(call({ panel: "web", url })).rejects.toThrow("local");
    await expect(call({ panel: "constructor" })).rejects.toThrow("unknown panel");
  });
});
