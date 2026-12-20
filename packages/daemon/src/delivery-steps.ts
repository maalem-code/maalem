import { forbidden } from "@maalem/protocol";
import type { EventData, GateOutcome, UserInfo } from "@maalem/protocol";
import { can } from "./auth.js";
import type { ChecksPolicy, CheckedSession } from "./checks-policy.js";

/** The part of a session that delivery writes to: the audit log. */
export interface DeliveryLog {
  note(kind: "delivery", data: EventData<"delivery">): void;
  noteCheckOverride(mount: string, reason: string, by: string, gate: GateOutcome): void;
}

/**
 * Runs a delivery step and records it in the session's log: the step when it worked, a `failed` entry (with the reason) when it did not,
 * so the audit shows attempts as well as results.
 */
export async function recorded(sess: DeliveryLog | undefined, action: string, mount: string, by: string, extra: Partial<EventData<"delivery">>, run: () => Promise<unknown>): Promise<void> {
  try {
    await run();
  } catch (err) {
    sess?.note("delivery", { action, mount, by, failed: true, message: (err instanceof Error ? err.message : String(err)).slice(0, 300) });
    throw err;
  }
  sess?.note("delivery", { action, mount, by, ...extra });
}

/**
 * Merging a session's branch into the source repository: admins only, only when the checks policy lets it through (or an admin
 * overrides with a reason), and always in the audit log, attempts that failed included.
 */
export async function mergeBranch(
  o: { me: UserInfo; sess: (CheckedSession & DeliveryLog) | undefined; mount: string; message: string; override?: string | undefined; checks: ChecksPolicy },
  land: () => Promise<unknown>,
): Promise<void> {
  if (!can.merge(o.me)) throw forbidden("only an admin can merge into the source repository");
  const { overridden } = o.checks.admitMerge(o.sess, o.mount, o.override);
  await recorded(o.sess, "merge", o.mount, o.me.id, { message: o.message.slice(0, 300) }, async () => {
    await land();
    // logged once the merge really happened, so the log never claims an override that did not take effect
    if (overridden && o.override) o.sess?.noteCheckOverride(o.mount, o.override, o.me.id, overridden);
  });
}

const OWN_VERBS = { commit: "commit its work", push: "push its work", pr: "open a pull request for it" } as const;

/**
 * Commit, push or open a pull request for a session's work: only the person who started the session (or an admin), recorded in the
 * session's log (failed attempts too). A refusal is not recorded: nothing was attempted.
 */
export async function deliverOwn(
  o: { me: UserInfo; sess: (DeliveryLog & { createdBy?: string | undefined }) | undefined; action: keyof typeof OWN_VERBS; mount: string; extra: Partial<EventData<"delivery">> },
  run: () => Promise<unknown>,
): Promise<void> {
  if (!can.deliver(o.me, o.sess?.createdBy)) throw forbidden(`only the person who started a session (or an admin) can ${OWN_VERBS[o.action]}`);
  await recorded(o.sess, o.action, o.mount, o.me.id, o.extra, run);
}
