import { execFile } from "node:child_process";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

/** What may be cloned: https, ssh and git URLs (and scp-style `git@host:path`). Never local paths, `file:` or helpers such as `ext::`. */
export function cloneUrlOk(url: string): boolean {
  if (/[\s\0]/.test(url) || url.startsWith("-")) return false;
  return /^(https?|ssh|git):\/\/[^/@\s]+(@[^/\s]+)?(\/|:\d+\/)[^\s]+$/i.test(url) || /^[\w.-]+@[\w.-]+:[^\s]+$/.test(url) || /^(https?|ssh|git):\/\/[\w.-]+(:\d+)?\/[^\s]+$/i.test(url);
}

/** A folder name from the URL: `https://github.com/acme/app.git` and `git@github.com:acme/app.git` give `app`. */
export function cloneName(url: string): string {
  const last = url.replace(/\/+$/, "").split(/[/:]/).pop() ?? "";
  return last.replace(/\.git$/i, "").replace(/[^\w.-]/g, "-").replace(/^[.-]+/, "") || "repo";
}

/**
 * Clone into `<dataDir>/clones/<name>` (a numbered suffix when taken). Never asks for a password on a terminal: a private
 * repository over https fails with git's message, ssh uses the daemon user's keys and refuses to prompt.
 */
export async function cloneRepo(dataDir: string, url: string): Promise<string> {
  if (!cloneUrlOk(url)) throw new Error("this does not look like a git URL (https://…, ssh://… or git@host:owner/repo.git)");
  const root = path.join(dataDir, "clones");
  await mkdir(root, { recursive: true });
  const base = cloneName(url);
  let dir = path.join(root, base);
  for (let i = 2; await exists(dir); i++) dir = path.join(root, `${base}-${i}`);
  try {
    await run("git", ["-c", "protocol.ext.allow=never", "-c", "protocol.file.allow=never", "clone", "--", url, dir], {
      timeout: 300_000,
      maxBuffer: 8 * 1024 * 1024,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_SSH_COMMAND: "ssh -o BatchMode=yes -o StrictHostKeyChecking=accept-new" },
    });
  } catch (e) {
    const err = e as { stderr?: string; message?: string };
    const text = String(err.stderr || err.message || "clone failed").trim().split("\n").filter((l) => !l.startsWith("Cloning into")).join(" ").slice(0, 400);
    throw new Error(text || "clone failed");
  }
  return dir;
}
async function exists(p: string) {
  const { access } = await import("node:fs/promises");
  return access(p).then(() => true, () => false);
}
