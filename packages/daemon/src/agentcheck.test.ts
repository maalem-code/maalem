import { describe, expect, test } from "bun:test";
import path from "node:path";
import type { AgentProvider } from "@maalem/ext-api";
import { checkAgent } from "./agentcheck.js";

const fixture = path.resolve(import.meta.dir, "../fixtures/scripted-agent.ts");
const scripted: AgentProvider = { id: "scripted", label: "Scripted", launch: () => ({ command: "bun", args: [fixture] }) };

describe("agent check", () => {
  test("a working agent passes every step, and answers when asked", async () => {
    const r = await checkAgent(scripted, { withReply: true });
    expect(r.ok).toBe(true);
    expect(r.steps.map((s) => s.id)).toEqual(["available", "start", "handshake", "session", "reply"]);
    expect(r.reply).toContain("OK");
  }, 30_000);
  test("without a reply it stops after the session", async () => {
    const r = await checkAgent(scripted, { withReply: false });
    expect(r.ok).toBe(true);
    expect(r.steps.at(-1)!.id).toBe("session");
  }, 30_000);
  test("an agent that is not available reports why, and nothing is started", async () => {
    const r = await checkAgent({ ...scripted, availability: async () => ({ ok: false, reason: "not installed" }), launch: () => { throw new Error("must not start"); } }, { withReply: false });
    expect(r).toEqual({ ok: false, steps: [{ id: "available", ok: false, detail: "not installed" }] });
  });
  test("a command that cannot start fails at the handshake", async () => {
    const r = await checkAgent({ ...scripted, launch: () => ({ command: "/nonexistent/maalem-agent", args: [] }) }, { withReply: false });
    expect(r.ok).toBe(false);
    expect(r.steps.at(-1)!.ok).toBe(false);
  }, 30_000);
  test("an agent that exits at once is reported", async () => {
    const r = await checkAgent({ ...scripted, launch: () => ({ command: "bun", args: ["-e", "console.error(\"not logged in\"); process.exit(3)"] }) }, { withReply: false });
    expect(r.ok).toBe(false);
    expect(r.steps.at(-1)!.detail).toContain("not logged in");
  }, 30_000);
});
