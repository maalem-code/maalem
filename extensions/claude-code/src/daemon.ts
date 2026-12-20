import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineExtension, type AgentProvider } from "@maalem/ext-api";
import { claudeHistory } from "./history.js";

// Resolve the adapter wherever the package manager put it (hoisted or per-workspace).
const ADAPTER_ENTRY = path.join(path.dirname(fileURLToPath(import.meta.resolve("@agentclientprotocol/claude-agent-acp"))), "index.js");

/**
 * Claude Code, through Anthropic's ACP adapter. It reuses the Claude Code login of the user running the daemon.
 * It is an extension like any other: nothing in the core knows about Claude, except that this agent is the default.
 */
export const claudeCode: AgentProvider = {
  id: "claude-code",
  label: "Claude Code",
  description: "Anthropic's coding agent (uses the Claude Code login of this machine).",
  // The adapter is a Node program; run it with Node even if the daemon runs on Bun.
  launch: () => ({ command: "node", args: [ADAPTER_ENTRY] }),
  // login, settings and history of Claude Code live in ~/.claude and ~/.claude.json (plus its dated backups)
  confinement: { writable: ["~/.claude", "~/.claude.json*", "~/.config/claude"] },
  // the agent may predict the user's next message (offered in the composer, accepted with Tab)
  clientCapabilities: { session: { promptSuggestions: {} } },
  // the sessions Claude Code kept in ~/.claude, to list, adopt and link
  history: claudeHistory(),
  // Claude Code's adapter names the tool and the parent call under `_meta.claudeCode`
  toolMeta: (meta) => {
    const c = (meta as { claudeCode?: { toolName?: unknown; parentToolUseId?: unknown } } | null | undefined)?.claudeCode;
    return { ...(typeof c?.toolName === "string" ? { name: c.toolName } : {}), parentId: typeof c?.parentToolUseId === "string" ? c.parentToolUseId : null };
  },
  // quota/status and quota/status_update are unstable ACP methods of this adapter
  quota: { statusMethod: "quota/status", updateMethod: "quota/status_update", supported: (caps) => !!caps && typeof caps === "object" && "quota" in caps },
};

export default defineExtension({
  id: "claude-code",
  name: "Claude Code",
  version: "0.1.0",
  description: "Run sessions with Claude Code.",
  activate: () => ({ agents: [claudeCode] }),
});
