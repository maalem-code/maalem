import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable, Writable } from "node:stream";
import * as acp from "@agentclientprotocol/sdk/unstable";
import type { AgentProvider } from "@maalem/ext-api";
import type { AgentCheckStep } from "@maalem/protocol";

export interface AgentCheck {
  ok: boolean;
  steps: AgentCheckStep[];
  reply?: string;
}

const within = <T>(p: Promise<T>, ms: number, what: string) =>
  new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`${what}: no answer after ${Math.round(ms / 1000)} s`)), ms);
    p.then((v) => (clearTimeout(t), resolve(v)), (e) => (clearTimeout(t), reject(e)));
  });
const msg = (e: unknown) => String(e instanceof Error ? e.message : e).split("\n")[0]!.slice(0, 300);

/**
 * Starts the agent in an empty temporary folder (no repository, no confinement: it is the same process a session would start)
 * and goes as far as it can: installed, starts, ACP handshake, opens a session, and, if asked, answers one short message.
 * Tool permission requests are refused: nothing here can change a file.
 */
export async function checkAgent(provider: AgentProvider, o: { withReply: boolean }): Promise<AgentCheck> {
  const steps: AgentCheckStep[] = [];
  let stderr = "";
  // the agent's own last words are usually the real reason ("not logged in", "command not found")
  const fail = (id: AgentCheckStep["id"], e: unknown): AgentCheck => {
    const last = stderr.trim().split("\n").pop()?.slice(0, 200);
    steps.push({ id, ok: false, detail: last && !msg(e).includes(last) ? `${msg(e)} — ${last}` : msg(e) });
    return { ok: false, steps };
  };

  try {
    const av = (await provider.availability?.()) ?? { ok: true as const };
    if (!av.ok) return fail("available", av.reason);
    steps.push({ id: "available", ok: true });
  } catch (e) {
    return fail("available", e);
  }

  const dir = await mkdtemp(path.join(tmpdir(), "maalem-agentcheck-"));
  let child: ReturnType<typeof spawn> | undefined;
  try {
    const launch = provider.launch({ cwd: dir });
    child = spawn(launch.command, launch.args, { cwd: dir, stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, ...launch.env } });
    child.stderr!.setEncoding("utf8");
    child.stderr!.on("data", (c: string) => (stderr = (stderr + c).slice(-2000)));
    const gone = new Promise<never>((_, reject) => {
      child!.once("error", (e) => reject(new Error(`cannot start: ${e.message}`)));
      child!.once("exit", (code) => reject(new Error(`the agent stopped (code ${code})${stderr ? `: ${stderr.trim().split("\n").pop()}` : ""}`)));
    });
    gone.catch(() => {}); // reported through the race below
    steps.push({ id: "start", ok: true });

    let text = "";
    const conn = acp
      .client({ name: "maalem" })
      .onNotification(acp.methods.client.session.update, ({ params }) => {
        const u = params.update as { sessionUpdate?: string; content?: { type?: string; text?: string } };
        if (u.sessionUpdate === "agent_message_chunk" && u.content?.type === "text") text += u.content.text ?? "";
      })
      .onRequest(acp.methods.client.session.requestPermission, () => Promise.resolve({ outcome: { outcome: "cancelled" } }))
      .connect(acp.ndJsonStream(Writable.toWeb(child.stdin!) as unknown as WritableStream<Uint8Array>, Readable.toWeb(child.stdout!) as unknown as ReadableStream<Uint8Array>));

    let init;
    try {
      init = await Promise.race([within(conn.agent.request(acp.methods.agent.initialize, { protocolVersion: acp.PROTOCOL_VERSION, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false } }, clientInfo: { name: "maalem", version: "0.0.0" } }), 30_000, "handshake"), gone]);
    } catch (e) {
      return fail("handshake", e);
    }
    const info = init.agentInfo as { name?: string; version?: string } | null | undefined;
    steps.push({ id: "handshake", ok: true, detail: info?.name ? `${info.name}${info.version ? ` ${info.version}` : ""}` : undefined });

    let sessionId: string;
    try {
      sessionId = (await Promise.race([within(conn.agent.request(acp.methods.agent.session.new, { cwd: dir, mcpServers: [] }), 30_000, "session"), gone])).sessionId;
    } catch (e) {
      return fail("session", e);
    }
    steps.push({ id: "session", ok: true });

    if (!o.withReply) return { ok: true, steps };
    try {
      await Promise.race([within(conn.agent.request(acp.methods.agent.session.prompt, { sessionId, prompt: [{ type: "text", text: "Reply with the single word OK." }] }), 90_000, "reply"), gone]);
    } catch (e) {
      return fail("reply", e);
    }
    steps.push({ id: "reply", ok: true });
    return { ok: true, steps, reply: text.trim().slice(0, 200) };
  } finally {
    child?.kill();
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
