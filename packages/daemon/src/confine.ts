import { spawnSync } from "node:child_process";
import { existsSync, realpathSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Confining an agent process to its session: it may write only inside the session's worktrees (and the few places it needs to work),
 * and may not read the secrets of the machine or of Maalem, nor the other sessions' worktrees. Everything it starts inherits this.
 * What it does NOT do: restrict the network (an agent needs its API), hide the rest of the filesystem from reading, or protect
 * against a process that is not started through Maalem. It is a seatbelt, not a virtual machine.
 */
export interface ConfinementPolicy {
  /** Folders (or files) the agent may write. `x*` also matches files starting with `x`. */
  writable: string[];
  /** Folders the agent may not read, unless inside a writable one (its own worktree). */
  denyRead: string[];
}
export type Engine = "seatbelt" | "bwrap" | "none";

/** What the person is shown: who can reach what. */
export interface ConfinementSummary {
  mode: "files" | "off";
  engine?: Engine;
  writable?: string[];
  denyRead?: string[];
  network?: "open";
}

/** Which confinement this machine offers. Windows has none (yet). */
export function detectEngine(platform: NodeJS.Platform = process.platform, exists: (p: string) => boolean = existsSync, hasBwrap: () => boolean = () => spawnSync("bwrap", ["--version"], { stdio: "ignore" }).status === 0): Engine {
  if (platform === "darwin" && exists("/usr/bin/sandbox-exec")) return "seatbelt";
  if (platform === "linux" && hasBwrap()) return "bwrap";
  return "none";
}

const real = (p: string) => {
  try {
    return realpathSync(p);
  } catch {
    return path.resolve(p);
  }
};
const expand = (p: string, home: string) => (p === "~" ? home : p.startsWith("~/") ? path.join(home, p.slice(2)) : p);

/** Secrets and other people's work: never readable by a confined agent. */
export function defaultDenyRead(home: string, dataDir: string, worktreeParents: string[]): string[] {
  return [
    ...[".ssh", ".aws", ".gnupg", ".kube", ".netrc", ".config/gh", ".config/gcloud", ".docker/config.json", ".azure", ".npmrc", ".pypirc"].map((x) => path.join(home, x)),
    path.join(home, "Library/Application Support/Google/Chrome"),
    path.join(home, "Library/Application Support/Firefox"),
    path.join(home, "Library/Cookies"),
    dataDir, // Maalem's own database, tokens and settings
    ...worktreeParents, // the worktrees of the other sessions of each repository
  ];
}

/** Places development tools write to as a matter of course. */
export const COMMON_WRITABLE = ["~/.cache", "~/.npm", "~/.bun", "~/Library/Caches", "~/.local/share", "/private/tmp", "/tmp", "/var/tmp"];

export function buildPolicy(o: { cwd: string; dirs: string[]; gitDirs: string[]; home?: string; dataDir: string; worktreeParents: string[]; provider?: string[]; tmp?: string }): ConfinementPolicy {
  const home = o.home ?? os.homedir();
  const own = [o.cwd, ...o.dirs, ...o.gitDirs].map(real);
  const writable = [...own, ...(o.provider ?? []).map((p) => expand(p, home)), ...COMMON_WRITABLE.map((p) => expand(p, home)), o.tmp ?? os.tmpdir()].map((p) => (p.endsWith("*") ? p : real(p)));
  return { writable: [...new Set(writable)], denyRead: defaultDenyRead(home, real(o.dataDir), o.worktreeParents.map(real)).map((p) => (existsSync(p) ? real(p) : p)) };
}

const lit = (p: string) => {
  if (/["\\\n\r\0]/.test(p)) throw new Error(`refusing to confine with an unsafe path: ${JSON.stringify(p)}`);
  return `"${p}"`;
};
const reEscape = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");

/** macOS Seatbelt profile (`sandbox-exec -p`). The last matching rule wins, so denials come first and allowances after. */
export function seatbeltProfile(p: ConfinementPolicy): string {
  const allowPath = (x: string, op: string) => (x.endsWith("*") ? `(allow ${op} (regex #"^${reEscape(x.slice(0, -1))}"))` : `(allow ${op} (subpath ${lit(x)}))`);
  return [
    "(version 1)",
    "(allow default)",
    "(deny file-write*)",
    ...p.writable.map((x) => allowPath(x, "file-write*")),
    '(allow file-write* (literal "/dev/null") (literal "/dev/zero") (literal "/dev/tty") (regex #"^/dev/(fd|pts|ttys|pty)"))',
    ...p.denyRead.map((x) => `(deny file-read* (subpath ${lit(x)}))`),
    // a confined agent still reads and writes its own worktrees, even when they sit under a denied folder
    ...p.writable.filter((x) => !x.endsWith("*")).map((x) => `(allow file-read* (subpath ${lit(x)}))`),
  ].join("\n");
}

/** Linux bubblewrap arguments: the same rules (read-only filesystem, writable worktrees, secrets hidden). Not run on Linux yet. */
export function bwrapArgs(p: ConfinementPolicy, kind: (x: string) => "dir" | "file" | undefined = (x) => (existsSync(x) ? (statSync(x).isDirectory() ? "dir" : "file") : undefined)): string[] {
  const args = ["--ro-bind", "/", "/", "--dev-bind", "/dev", "/dev", "--proc", "/proc"];
  // secrets: a folder is replaced by an empty one, a file by an empty file (before the writable folders, which may sit under them)
  for (const x of p.denyRead) {
    const k = kind(x);
    if (k === "dir") args.push("--tmpfs", x);
    else if (k === "file") args.push("--ro-bind", "/dev/null", x);
  }
  for (const x of p.writable) if (!x.endsWith("*") && kind(x)) args.push("--bind", x, x);
  return [...args, "--die-with-parent", "--"];
}

/** Wraps a launch so the agent runs confined. Throws when the engine cannot confine. */
export function confine<L extends { command: string; args: string[] }>(launch: L, policy: ConfinementPolicy, engine: Engine): L {
  if (engine === "seatbelt") return { ...launch, command: "/usr/bin/sandbox-exec", args: ["-p", seatbeltProfile(policy), launch.command, ...launch.args] };
  if (engine === "bwrap") return { ...launch, command: "bwrap", args: [...bwrapArgs(policy), launch.command, ...launch.args] };
  throw new Error("no confinement engine on this machine (macOS: sandbox-exec, Linux: bubblewrap)");
}

export const summarize = (policy: ConfinementPolicy, engine: Engine): ConfinementSummary => ({ mode: "files", engine, writable: policy.writable, denyRead: policy.denyRead, network: "open" });
