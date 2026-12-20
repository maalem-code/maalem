import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import path from "node:path";
import type { AgentProvider } from "@maalem/ext-api";
import { buildPolicy, confine, detectEngine, summarize, type ConfinementSummary } from "./confine.js";
import type { Mount } from "./worktree-files.js";

export interface AgentProcess {
  child: ChildProcessWithoutNullStreams;
  /** What the confinement did (or `{ mode: "off" }`), to be recorded in the session's log. */
  confinement: ConfinementSummary | { mode: "off" };
}

/**
 * Starts an agent's process for a session: the provider's command, wrapped by the confinement the workspace asks for. Every way
 * to spawn an agent goes through here (see "Agent confinement" in CLAUDE.md).
 */
export function spawnAgent(o: { provider: AgentProvider; cwd: string; mounts: readonly Mount[]; confinement: "off" | "files"; dataDir: string }): AgentProcess {
  let launch = o.provider.launch({ cwd: o.cwd });
  let confinement: AgentProcess["confinement"] = { mode: "off" };
  if (o.confinement === "files") {
    const engine = detectEngine();
    if (engine === "none") throw new Error("le confinement des agents est exigé pour ce workspace, mais cette machine ne sait pas confiner (macOS : sandbox-exec, Linux : bubblewrap) : désactivez le réglage « Confiner les agents » ou changez de machine");
    const policy = buildPolicy({
      cwd: o.cwd, dirs: o.mounts.map((m) => m.dir), gitDirs: o.mounts.map((m) => path.join(m.repoRoot, ".git")),
      dataDir: o.dataDir, worktreeParents: [...new Set(o.mounts.map((m) => path.join(path.dirname(m.repoRoot), ".maalem-worktrees")))], provider: o.provider.confinement?.writable,
    });
    launch = confine(launch, policy, engine);
    confinement = summarize(policy, engine);
  }
  const child = spawn(launch.command, launch.args, { cwd: o.cwd, stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, ...launch.env } });
  return { child, confinement };
}
