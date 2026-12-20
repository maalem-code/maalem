import { describe, expect, test } from "bun:test";
import type { CheckDef, SessionEvent } from "@maalem/protocol";
import { ChecksPolicy, type CheckedSession } from "./checks-policy.js";
import { deliverOwn, mergeBranch, recorded, type DeliveryLog } from "./delivery-steps.js";

let seq = 0;
const ev = (kind: string, data: unknown): SessionEvent => ({ seq: ++seq, ts: seq, kind, data });
const green: SessionEvent[] = [
  ev("check_started", { runId: "r1", checkId: "c1", name: "tests", command: "x", mount: "app" }),
  ev("check_finished", { runId: "r1", status: "passed", exitCode: 0, durationMs: 1, output: "" }),
];
const red: SessionEvent[] = [
  ev("check_started", { runId: "r2", checkId: "c1", name: "tests", command: "x", mount: "app" }),
  ev("check_finished", { runId: "r2", status: "failed", exitCode: 1, durationMs: 1, output: "boom" }),
];
const defs: CheckDef[] = [{ id: "c1", workspaceId: "w", name: "tests", command: "x", createdAt: 1 }];

const policy = (settings: Record<string, boolean> = {}, d: CheckDef[] = defs) =>
  new ChecksPolicy({ defs: (w) => (w === "w" ? d : []), setting: (w, k) => (w === "w" ? settings[k] : undefined) });
const sess = (events: SessionEvent[], workspaceId: string | null = "w"): CheckedSession => ({ workspaceId: workspaceId ?? undefined, events });

describe("ChecksPolicy.runOnTurnEnd", () => {
  test("runs the workspace's checks only when the workspace asks for it", () => {
    expect(policy({ "checks.runOnTurnEnd": true }).runOnTurnEnd(sess([]))).toEqual(defs);
    expect(policy({}).runOnTurnEnd(sess([]))).toEqual([]);
    expect(policy({ "checks.runOnTurnEnd": true }).runOnTurnEnd(sess([], null))).toEqual([]);
  });
});

describe("ChecksPolicy.admitMerge", () => {
  const on = { "checks.requireForMerge": true };
  test("not required: anything goes, even red", () => {
    expect(policy({}).admitMerge(sess(red), "app")).toEqual({});
  });
  test("required and green: through", () => {
    expect(policy(on).admitMerge(sess(green), "app")).toEqual({});
  });
  test("required and red or missing: refused with what is wrong", () => {
    expect(() => policy(on).admitMerge(sess(red), "app")).toThrow("checks are not green");
    expect(() => policy(on).admitMerge(sess([]), "app")).toThrow("tests");
  });
  test("an override with a reason lets it through and returns what was not green", () => {
    const r = policy(on).admitMerge(sess(red), "app", "hotfix, tests are flaky");
    expect(r.overridden).toMatchObject({ ok: false, failing: ["tests"] });
  });
  test("a green gate with an override gives nothing to log", () => {
    expect(policy(on).admitMerge(sess(green), "app", "reason")).toEqual({});
  });
  test("a branch with no session or no workspace is not gated", () => {
    expect(policy(on).admitMerge(undefined, "app")).toEqual({});
    expect(policy(on).admitMerge(sess(red, null), "app")).toEqual({});
  });
  test("the forge panel has no override", () => {
    expect(() => policy(on).admitForgeLanding(sess(red), "app")).toThrow("checks are not green");
    expect(() => policy(on).admitForgeLanding(sess(green), "app")).not.toThrow();
    expect(() => policy({}).admitForgeLanding(sess(red), "app")).not.toThrow();
  });
});

class Log implements DeliveryLog {
  notes: unknown[] = [];
  overrides: unknown[] = [];
  note(_k: "delivery", d: unknown) {
    this.notes.push(d);
  }
  noteCheckOverride(...a: unknown[]) {
    this.overrides.push(a);
  }
}
const admin = { id: "root", name: "Root", role: "admin" } as never;
const member = { id: "ana", name: "Ana", role: "member" } as never;
const withLog = (events: SessionEvent[]) => Object.assign(new Log(), sess(events));
const on = policy({ "checks.requireForMerge": true });

describe("recorded", () => {
  test("logs the step when it worked and a failed entry when it did not", async () => {
    const l = new Log();
    await recorded(l, "push", "app", "ana", { remote: "origin" }, async () => {});
    await expect(recorded(l, "push", "app", "ana", {}, async () => { throw new Error("rejected"); })).rejects.toThrow("rejected");
    expect(l.notes).toEqual([{ action: "push", mount: "app", by: "ana", remote: "origin" }, { action: "push", mount: "app", by: "ana", failed: true, message: "rejected" }]);
  });
});

describe("mergeBranch", () => {
  test("only an admin; nothing is run or logged otherwise", async () => {
    const l = withLog(green);
    let ran = false;
    await expect(mergeBranch({ me: member, sess: l, mount: "app", message: "m", checks: on }, async () => void (ran = true))).rejects.toThrow("only an admin");
    expect(ran).toBe(false);
    expect(l.notes).toEqual([]);
  });
  test("red checks stop it before anything runs, and nothing claims an attempt", async () => {
    const l = withLog(red);
    let ran = false;
    await expect(mergeBranch({ me: admin, sess: l, mount: "app", message: "m", checks: on }, async () => void (ran = true))).rejects.toThrow("checks are not green");
    expect(ran).toBe(false);
  });
  test("a green merge is logged with its message", async () => {
    const l = withLog(green);
    await mergeBranch({ me: admin, sess: l, mount: "app", message: "ship it", checks: on }, async () => {});
    expect(l.notes).toEqual([{ action: "merge", mount: "app", by: "root", message: "ship it" }]);
    expect(l.overrides).toEqual([]);
  });
  test("an override is logged once the merge happened, with who and why", async () => {
    const l = withLog(red);
    await mergeBranch({ me: admin, sess: l, mount: "app", message: "m", override: "urgent", checks: on }, async () => {});
    expect(l.overrides).toHaveLength(1);
    expect((l.overrides[0] as unknown[]).slice(0, 3)).toEqual(["app", "urgent", "root"]);
  });
  test("a merge that fails is logged as failed and the override is not claimed", async () => {
    const l = withLog(red);
    await expect(mergeBranch({ me: admin, sess: l, mount: "app", message: "m", override: "urgent", checks: on }, async () => { throw new Error("conflict"); })).rejects.toThrow("conflict");
    expect(l.overrides).toEqual([]);
    expect(l.notes).toEqual([{ action: "merge", mount: "app", by: "root", failed: true, message: "conflict" }]);
  });
  test("a branch with no session is merged and simply not logged", async () => {
    let ran = false;
    await mergeBranch({ me: admin, sess: undefined, mount: "app", message: "m", checks: on }, async () => void (ran = true));
    expect(ran).toBe(true);
  });
});

describe("deliverOwn", () => {
  const log = () => {
    const notes: unknown[] = [];
    return { notes, sess: { createdBy: "ana", note: (_k: "delivery", d: unknown) => void notes.push(d), noteCheckOverride: () => {} } as DeliveryLog & { createdBy: string } };
  };
  const user = (id: string, role: "admin" | "member") => ({ id, name: id, role }) as never;
  test("the author may commit, and it is recorded with the extras", async () => {
    const { notes, sess } = log();
    let ran = 0;
    await deliverOwn({ me: user("ana", "member"), sess, action: "commit", mount: "app", extra: { message: "fix" } }, async () => void ran++);
    expect(ran).toBe(1);
    expect(notes).toEqual([{ action: "commit", mount: "app", by: "ana", message: "fix" }]);
  });
  test("an admin may push someone else's work", async () => {
    const { notes, sess } = log();
    await deliverOwn({ me: user("root", "admin"), sess, action: "push", mount: "app", extra: {} }, async () => {});
    expect(notes).toEqual([{ action: "push", mount: "app", by: "root" }]);
  });
  test("another member is refused for each action, and nothing runs or is recorded", async () => {
    for (const [action, text] of [["commit", "commit its work"], ["push", "push its work"], ["pr", "open a pull request for it"]] as const) {
      const { notes, sess } = log();
      let ran = 0;
      await expect(deliverOwn({ me: user("bob", "member"), sess, action, mount: "app", extra: {} }, async () => void ran++)).rejects.toThrow(`can ${text}`);
      expect(ran).toBe(0);
      expect(notes).toEqual([]);
    }
  });
  test("a failing step is recorded as failed and the error goes on", async () => {
    const { notes, sess } = log();
    await expect(deliverOwn({ me: user("ana", "member"), sess, action: "pr", mount: "app", extra: { title: "T" } }, async () => { throw new Error("gh down"); })).rejects.toThrow("gh down");
    expect(notes).toEqual([{ action: "pr", mount: "app", by: "ana", failed: true, message: "gh down" }]);
  });
});

describe("recorded, atomic state", () => {
  test("the state write and the success entry run inside one transaction; a failed write leaves no entry", async () => {
    const order: string[] = [];
    const l = { note: (_k: string, d: unknown) => void order.push(`note:${(d as { action: string }).action}`), atomically: (fn: () => void) => { order.push("begin"); fn(); order.push("commit"); }, noteCheckOverride() {} } as unknown as DeliveryLog;
    await recorded(l, "push", "app", "ana", { remote: "origin" }, async (atomic) => { atomic(() => void order.push("write")); });
    expect(order).toEqual(["begin", "write", "note:push", "commit"]);
    order.length = 0;
    const throwing = { ...l, atomically: (fn: () => void) => { fn(); } } as unknown as DeliveryLog;
    const failing = { note: (_k: string, d: unknown) => void order.push(`note:${(d as { failed?: boolean }).failed ? "failed" : "ok"}`), atomically: (fn: () => void) => fn(), noteCheckOverride() {} } as unknown as DeliveryLog;
    await expect(recorded(failing, "push", "app", "ana", {}, async (atomic) => { atomic(() => { throw new Error("disk full"); }); })).rejects.toThrow("disk full");
    expect(order).toEqual(["note:failed"]);
    void throwing;
  });
  test("a step that writes no state gets its entry after it ran, once", async () => {
    const notes: unknown[] = [];
    const l = { note: (_k: string, d: unknown) => void notes.push(d), noteCheckOverride() {} } as unknown as DeliveryLog;
    await recorded(l, "commit", "app", "ana", { message: "m" }, async () => {});
    expect(notes).toHaveLength(1);
  });
});
