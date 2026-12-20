import { checksGate, describeGate, foldChecks, type CheckDef, type GateOutcome, type SessionEvent } from "@maalem/protocol";

/** What the checks policy needs to know about a session. */
export interface CheckedSession {
  workspaceId?: string | undefined;
  events: SessionEvent[];
}

/**
 * The workspace's rules about checks, in one place: when they run on their own, and when they stand between a branch and the
 * source repository. Every path that lands a branch (the Delivery view, the forge panel) asks this, so none can skip it.
 */
export class ChecksPolicy {
  constructor(
    private readonly deps: {
      /** The checks an admin defined for a workspace. */
      defs: (workspaceId: string) => CheckDef[];
      setting: (workspaceId: string, key: string) => boolean | undefined;
    },
  ) {}

  /** The checks to run when a turn ends (the workspace asks for it), or none. */
  runOnTurnEnd(s: CheckedSession): CheckDef[] {
    if (!s.workspaceId || !this.deps.setting(s.workspaceId, "checks.runOnTurnEnd")) return [];
    return this.deps.defs(s.workspaceId);
  }

  /** Is a green result required before merging, and what is it for this worktree? `undefined` = not required. */
  gate(s: CheckedSession, mount: string): GateOutcome | undefined {
    if (!s.workspaceId || !this.deps.setting(s.workspaceId, "checks.requireForMerge")) return undefined;
    return checksGate(this.deps.defs(s.workspaceId), foldChecks(s.events), mount);
  }

  /**
   * Lets a merge through, or throws. An admin may override a red gate by giving a reason: the returned gate is what was not green,
   * to be logged once the merge really happened. A branch that is not a session's (no session) is not gated.
   */
  admitMerge(s: CheckedSession | undefined, mount: string, override?: string): { overridden?: GateOutcome } {
    const gate = s ? this.gate(s, mount) : undefined;
    if (!gate || gate.ok) return {};
    if (!override) throw new Error(`checks are not green : ${describeGate(gate)}`);
    return { overridden: gate };
  }

  /** The forge panel has no override: red means no. */
  admitForgeLanding(s: CheckedSession | undefined, mount: string): void {
    this.admitMerge(s, mount);
  }
}
