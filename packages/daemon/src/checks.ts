import { spawn } from "node:child_process";

export interface CommandResult {
  status: "passed" | "failed" | "timeout" | "error";
  exitCode?: number;
  durationMs: number;
  /** Last part of stdout and stderr together. */
  output: string;
}

const TAIL = 8000;
/** Variables that carry credentials the daemon holds: a check does not need them. */
const stripEnv = (env: NodeJS.ProcessEnv) => Object.fromEntries(Object.entries(env).filter(([k]) => !/^(MAALEM_|GITLAB_TOKEN$|GITHUB_TOKEN$|GH_TOKEN$)/.test(k)));

/**
 * Runs a shell command in `cwd` and reports how it ended. It runs with the daemon's privileges and is *not* sandboxed:
 * the commands are written by an admin, but they execute code from the session's worktree (a test suite runs what the agent wrote).
 */
export function runCommand(cwd: string, command: string, opts: { timeoutMs?: number } = {}): Promise<CommandResult> {
  const timeoutMs = opts.timeoutMs ?? 10 * 60_000;
  const started = Date.now();
  const win = process.platform === "win32";
  return new Promise((resolve) => {
    let out = "";
    let timedOut = false;
    let done = false;
    const finish = (r: Omit<CommandResult, "durationMs" | "output">) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ ...r, durationMs: Date.now() - started, output: out.slice(-TAIL) });
    };
    const child = spawn(win ? "cmd.exe" : "sh", win ? ["/d", "/s", "/c", command] : ["-c", command], { cwd, env: stripEnv(process.env), detached: !win, stdio: ["ignore", "pipe", "pipe"] });
    const take = (b: Buffer) => {
      out += b.toString("utf8");
      if (out.length > TAIL * 4) out = out.slice(-TAIL * 2); // keep memory flat on chatty commands
    };
    child.stdout.on("data", take);
    child.stderr.on("data", take);
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        if (win) child.kill();
        else process.kill(-child.pid!, "SIGKILL"); // the whole group: the shell and what it started
      } catch {
        /* already gone */
      }
    }, timeoutMs);
    child.on("error", (e) => {
      out += `\n${e.message}`;
      finish({ status: "error" });
    });
    child.on("close", (code) => finish(timedOut ? { status: "timeout" } : code === 0 ? { status: "passed", exitCode: 0 } : { status: "failed", ...(code !== null ? { exitCode: code } : {}) }));
  });
}
