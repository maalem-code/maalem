import { spawn } from "node:child_process";
import path from "node:path";

/**
 * Signing an agent in again, from Maalem. An ACP agent that needs a login advertises "terminal" auth methods: a command the client runs
 * (for Claude Code, the adapter's own `claude auth login`, which opens the browser for the OAuth step and waits for it). Maalem runs it
 * on the machine of the daemon and shows what it prints; the agent then picks the new credentials up.
 */

export interface LoginMethod {
  id: string;
  name: string;
  description?: string;
  command: string;
  args: string[];
}

/** The methods of an `initialize` answer that a client can run (those carrying `_meta["terminal-auth"]`). */
export function loginMethods(authMethods: unknown): LoginMethod[] {
  if (!Array.isArray(authMethods)) return [];
  const out: LoginMethod[] = [];
  for (const m of authMethods) {
    const meta = (m as { _meta?: { "terminal-auth"?: { command?: unknown; args?: unknown } } } | null)?._meta?.["terminal-auth"];
    const id = (m as { id?: unknown })?.id;
    if (typeof id !== "string" || typeof meta?.command !== "string" || !Array.isArray(meta.args) || !meta.args.every((a) => typeof a === "string")) continue;
    const name = (m as { name?: unknown }).name;
    const description = (m as { description?: unknown }).description;
    out.push({ id, name: typeof name === "string" ? name : id, ...(typeof description === "string" ? { description } : {}), command: meta.command, args: meta.args as string[] });
  }
  return out;
}

/**
 * Only a login that is the agent's own program run again (same program, same script) is run: an agent we do not know cannot make the
 * daemon execute whatever command it names. `launch` is what Maalem itself starts the agent with.
 */
export function isOwnLogin(m: LoginMethod, launch: { command: string; args: string[] }): boolean {
  const base = (p: string) => path.basename(p).replace(/\.exe$/i, "");
  return base(m.command) === base(launch.command) && launch.args.length > 0 && m.args[0] === launch.args[0];
}

/** An ACP "authentication required" error (JSON-RPC code -32000), or a message that says the same. */
export function isAuthRequired(err: unknown): boolean {
  const code = (err as { code?: unknown } | null)?.code;
  if (code === -32000) return true;
  const msg = String(err instanceof Error ? err.message : err);
  return /auth(entication)?[ _-]?required|not (logged|signed) in|please run \/login|invalid (api key|authentication credentials)|oauth|\b401\b/i.test(msg);
}

export interface LoginRun {
  done: Promise<{ code: number | null }>;
  stop(): void;
}

/** Runs the login command; `onText` gets what it prints. It is stopped after `timeoutMs` (the person never came back from the browser). */
export function runLogin(m: LoginMethod, o: { env: NodeJS.ProcessEnv; cwd?: string; timeoutMs?: number; onText(text: string): void }): LoginRun {
  const child = spawn(m.command, m.args, { cwd: o.cwd, env: o.env, stdio: ["ignore", "pipe", "pipe"] });
  for (const s of [child.stdout, child.stderr]) {
    s.setEncoding("utf8");
    s.on("data", (chunk: string) => o.onText(chunk));
  }
  const timer = setTimeout(() => child.kill("SIGTERM"), o.timeoutMs ?? 5 * 60_000);
  const done = new Promise<{ code: number | null }>((resolve) => {
    child.once("error", (err) => {
      o.onText(String(err.message));
      resolve({ code: null });
    });
    child.once("exit", (code) => resolve({ code }));
  }).finally(() => clearTimeout(timer));
  return { done, stop: () => void child.kill("SIGTERM") };
}
