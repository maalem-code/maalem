import { execFile } from "node:child_process";
import { defineExtension, type AgentProvider } from "@maalem/ext-api";
import { z } from "zod";

/**
 * Other agents without writing code: anything that speaks ACP over stdio can be declared in `<data>/config.json`.
 *
 *   { "extensions": { "config": { "acp-custom": { "agents": [
 *       { "id": "gemini", "label": "Gemini CLI", "command": "gemini", "args": ["--experimental-acp"] }
 *   ] } } } }
 */
const AgentConfig = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,40}$/),
  label: z.string().min(1).max(60),
  description: z.string().max(300).optional(),
  command: z.string().min(1).max(500),
  args: z.array(z.string().max(1000)).max(50).default([]),
  env: z.record(z.string(), z.string().max(4000)).optional(),
});
const Config = z.object({ agents: z.array(AgentConfig).max(20).default([]) });

const onPath = (cmd: string) =>
  new Promise<boolean>((resolve) => {
    if (cmd.includes("/")) return resolve(true); // a path: let the launch report a problem
    execFile(process.platform === "win32" ? "where" : "which", [cmd], (err) => resolve(!err));
  });

export default defineExtension({
  id: "acp-custom",
  name: "Custom ACP agents",
  version: "0.1.0",
  description: "Declare any ACP agent (command + arguments) in the configuration file.",
  activate(ctx) {
    const parsed = Config.safeParse(ctx.config);
    if (!parsed.success) throw new Error(`invalid configuration: ${parsed.error.issues[0]?.path.join(".")}: ${parsed.error.issues[0]?.message}`);
    const agents: AgentProvider[] = parsed.data.agents.map((a) => ({
      id: a.id,
      label: a.label,
      ...(a.description ? { description: a.description } : {}),
      availability: async () => ((await onPath(a.command)) ? { ok: true as const } : { ok: false as const, reason: `"${a.command}" not found on PATH` }),
      launch: () => ({ command: a.command, args: a.args, ...(a.env ? { env: a.env } : {}) }),
    }));
    return { agents };
  },
});
