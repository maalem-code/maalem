import type { SessionState } from "@maalem/protocol";

/**
 * What a session's state allows, as pure functions: the rules the state machine of `Session` applies,
 * kept apart so they can be read and tested without an agent. `claimed` is the synchronous claim a
 * prompt takes between being accepted and the state becoming `working`.
 */

/** A turn is in flight (or about to be): a second one must not start. */
export function turnRunning(state: SessionState, claimed: boolean): boolean {
  return claimed || state === "working" || state === "waiting-approval";
}

/** Busy for the queue: a turn, or the agent still starting. */
export function busyForQueue(state: SessionState, claimed: boolean): boolean {
  return turnRunning(state, claimed) || state === "starting";
}

/** Options (model, mode…) are not changed in the middle of a turn: a change asked then waits for its end. */
export function canChangeOptions(state: SessionState): boolean {
  return state !== "working" && state !== "waiting-approval";
}

/** A session that stopped (or failed) can be brought back, provided its worktrees are still there. */
export function isResumable(state: SessionState, worktreesExist: boolean): boolean {
  return (state === "suspended" || state === "failed") && worktreesExist;
}

/** Had an agent running, or starting, when the daemon stopped (remembered in the log so the next start resumes it). */
export function wasActive(state: SessionState): boolean {
  return state === "idle" || state === "starting" || state === "working" || state === "waiting-approval";
}

/** A turn was cut short by a stop or a restart. */
export function interruptedByStop(state: SessionState): boolean {
  return state === "working" || state === "waiting-approval" || state === "starting";
}

export type SubmitPlan = "send" | "queue" | "queue-and-resume" | "queue-and-drain" | "closed" | "full";

/** What to do with a prompt the human typed. */
export function planSubmit(o: { state: SessionState; claimed: boolean; queued: number; max: number }): SubmitPlan {
  const busy = busyForQueue(o.state, o.claimed);
  if (!busy && o.queued === 0) return "send";
  if (o.state === "closed") return "closed";
  if (o.queued >= o.max) return "full";
  if (o.state === "suspended" || o.state === "failed") return "queue-and-resume";
  return "queue-and-drain";
}

/** The queue's first prompt goes out only when the agent is idle, no turn is claimed and no budget blocks it. */
export function canDrain(o: { state: SessionState; claimed: boolean; queued: number; overBudget: boolean }): boolean {
  return o.queued > 0 && !o.claimed && o.state === "idle" && !o.overBudget;
}
