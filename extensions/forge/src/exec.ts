import { execFile } from "node:child_process";

/** Run a program (never through a shell), optionally feeding stdin. Resolves with stdout. */
export function run(cmd: string, args: string[], opts: { cwd?: string; input?: string; timeoutMs?: number; maxBytes?: number } = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(cmd, args, { cwd: opts.cwd, timeout: opts.timeoutMs ?? 30_000, maxBuffer: opts.maxBytes ?? 64 * 1024 * 1024, env: { ...process.env, GH_PROMPT_DISABLED: "1", GIT_TERMINAL_PROMPT: "0", NO_COLOR: "1" } }, (err, stdout, stderr) => {
      if (!err) return resolve(stdout);
      const text = String(stderr || stdout || err.message).trim();
      reject(new Error(text.split("\n").slice(0, 3).join(" ").slice(0, 400) || `${cmd} failed`));
    });
    if (opts.input !== undefined) child.stdin?.end(opts.input);
  });
}
