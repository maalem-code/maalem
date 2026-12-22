import { describe, expect, test } from "bun:test";
import { busyForQueue, canChangeOptions, canDrain, interruptedByStop, isResumable, planSubmit, turnRunning, wasActive } from "./session-rules.js";

describe("session rules", () => {
  test("a claimed turn counts as running before the state says so", () => {
    expect(turnRunning("idle", true)).toBe(true);
    expect(turnRunning("idle", false)).toBe(false);
    expect(turnRunning("waiting-approval", false)).toBe(true);
    expect(busyForQueue("starting", false)).toBe(true);
    expect(turnRunning("starting", false)).toBe(false);
  });
  test("options wait for the end of a turn", () => {
    expect(canChangeOptions("working")).toBe(false);
    expect(canChangeOptions("idle")).toBe(true);
  });
  test("resumable needs a stopped state and worktrees", () => {
    expect(isResumable("suspended", true)).toBe(true);
    expect(isResumable("failed", false)).toBe(false);
    expect(isResumable("idle", true)).toBe(false);
  });
  test("active at shutdown and interrupted", () => {
    expect(wasActive("idle")).toBe(true);
    expect(wasActive("starting")).toBe(true);
    expect(wasActive("suspended")).toBe(false);
    expect(interruptedByStop("starting")).toBe(true);
    expect(interruptedByStop("idle")).toBe(false);
  });
  test("submit plans", () => {
    const base = { claimed: false, queued: 0, max: 2 };
    expect(planSubmit({ ...base, state: "idle" })).toBe("send");
    expect(planSubmit({ ...base, state: "suspended" })).toBe("send");
    expect(planSubmit({ ...base, state: "working" })).toBe("queue-and-drain");
    expect(planSubmit({ ...base, state: "idle", queued: 1 })).toBe("queue-and-drain");
    expect(planSubmit({ ...base, state: "failed", queued: 1 })).toBe("queue-and-resume");
    expect(planSubmit({ ...base, state: "closed", queued: 1 })).toBe("closed");
    expect(planSubmit({ ...base, state: "working", queued: 2 })).toBe("full");
    expect(planSubmit({ ...base, state: "idle", claimed: true })).toBe("queue-and-drain");
  });
  test("drain conditions", () => {
    const ok = { state: "idle" as const, claimed: false, queued: 1, overBudget: false };
    expect(canDrain(ok)).toBe(true);
    expect(canDrain({ ...ok, queued: 0 })).toBe(false);
    expect(canDrain({ ...ok, claimed: true })).toBe(false);
    expect(canDrain({ ...ok, state: "working" })).toBe(false);
    expect(canDrain({ ...ok, overBudget: true })).toBe(false);
  });
});
