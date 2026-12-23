import { describe as suite, expect, test } from "vitest";
import type { AttentionItem } from "./attention";
import { describe } from "./desktopnotify";

const names = { allow: "Allow once", reject: "Reject" };
const item = (ask?: AttentionItem["ask"]): AttentionItem => ({ sessionId: "s1", kind: "approval", title: "build", count: 1, since: 1, ...(ask ? { ask } : {}) });

suite("desktop notification", () => {
  test("shows the question and offers only one-time answers", () => {
    const d = describe(item({ id: "p1", title: "rm old.log", options: [{ optionId: "a", kind: "allow_always", name: "Always" }, { optionId: "o", kind: "allow_once", name: "Once" }, { optionId: "r", kind: "reject_once", name: "No" }] }), "waiting", names);
    expect(d.body).toBe("rm old.log");
    expect(d.actions).toEqual([{ action: "allow", title: "Allow once" }, { action: "reject", title: "Reject" }]);
    expect(d.data).toEqual({ session: "s1", permission: "p1", choices: { allow: "o", reject: "r" } });
  });
  test("without a question there is only the label, and no button", () => {
    expect(describe(item(), "has finished", names)).toEqual({ body: "has finished", actions: [], data: { session: "s1" } });
  });
});
