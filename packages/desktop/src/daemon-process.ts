/** Stopping the daemon this app started. No Electron here: the glue is in main.ts and updater.ts. */
import type { ChildProcess } from "node:child_process";

/**
 * The daemon obeys "shutdown" on its stdin only when started with this argument. A pipe rather than a signal: on Windows every signal
 * Node sends ends the process at once, so its sessions were never marked as suspended and did not come back at the next start.
 */
export const STDIN_CONTROL = "--stdin-control";
export const DAEMON_STDIO = ["pipe", "inherit", "inherit"] as const;

/** Longer than the daemon's own deadline (15 s, `shutdown` in packages/daemon/src/main.ts). */
const DEADLINE = 20_000;

export type Stopped = "clean" | "killed" | "gone";

const running = new WeakMap<ChildProcess, Promise<Stopped>>();

/** Resolves once the process no longer exists, whatever it took; callers that come during a stop share it. */
export function stopDaemon(child: ChildProcess, deadline = DEADLINE): Promise<Stopped> {
  const known = running.get(child);
  if (known) return known;
  if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) return Promise.resolve("gone");
  const stop = new Promise<Stopped>((resolve) => {
    const force = setTimeout(() => child.kill("SIGKILL"), deadline);
    child.once("exit", (code) => {
      clearTimeout(force);
      resolve(code === 0 ? "clean" : "killed");
    });
    child.stdin?.on("error", () => {}); // it went away while we were asking: the exit or the deadline settles it
    child.stdin?.write("shutdown\n");
  });
  running.set(child, stop);
  return stop;
}
