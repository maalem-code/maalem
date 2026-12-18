// A tiny ACP agent with no model behind it, to prove that the core works with something that is not Claude.
// Prompt "write <path> <text>": asks permission, writes the file through the client, answers in a message.
// A prompt that starts with "You are the reviewer": comments on the first added line of the diff it was given, through the review_comment MCP tool (and tries a file outside the diff, which must be refused).
// Prompt "probe write|read <path>" or "probe sh <command>": tries it as the agent process itself and says whether the OS allowed it (used to test confinement).
// Prompt "slow <ms> <text>": waits, then echoes (a turn that lasts, to test queueing). Anything else is echoed. It speaks ACP over stdio like any other agent: run it as `bun packages/daemon/fixtures/scripted-agent.ts`.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { Readable, Writable } from "node:stream";
import * as acp from "@agentclientprotocol/sdk";

let n = 0;
const cwds = new Map<string, string>();
const mcp = new Map<string, { url: string; headers: { name: string; value: string }[] }>();
let rpcId = 0;
const spent = new Map<string, number>();
/** Every turn costs 0.40 and uses 15 tokens: enough to test usage and budgets without a model. */
async function bill(client: { notify: (m: never, p: never) => unknown }, sessionId: string) {
  const total = (spent.get(sessionId) ?? 0) + 0.4;
  spent.set(sessionId, total);
  await (client as any).notify(acp.methods.client.session.update, { sessionId, update: { sessionUpdate: "usage_update", used: 100, size: 1000, cost: { amount: total, currency: "USD" } } });
  return { inputTokens: 10, outputTokens: 5, totalTokens: 15 };
}
async function callTool(sessionId: string, args: Record<string, unknown>): Promise<string> {
  const srv = mcp.get(sessionId);
  if (!srv) return "no mcp server";
  const res = await fetch(srv.url, { method: "POST", headers: { "content-type": "application/json", ...Object.fromEntries(srv.headers.map((h) => [h.name, h.value])) }, body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method: "tools/call", params: { name: "review_comment", arguments: args } }) });
  const j = (await res.json()) as { result?: { content: { text: string }[]; isError?: boolean } };
  return `${j.result?.isError ? "error" : "ok"}: ${j.result?.content[0]?.text ?? ""}`;
}
const text = (blocks: { type: string; text?: string }[]) => blocks.map((b) => (b.type === "text" ? b.text ?? "" : "")).join("");

const app = acp
  .agent({ name: "scripted-agent" })
  .onRequest(acp.methods.agent.initialize, () => ({
    protocolVersion: acp.PROTOCOL_VERSION,
    agentInfo: { name: "scripted-agent", version: "0.0.1" },
    agentCapabilities: { mcpCapabilities: { http: true } },
  }))
  .onRequest(acp.methods.agent.session.new, ({ params }) => {
    const sessionId = `scripted-${++n}`;
    cwds.set(sessionId, params.cwd);
    const http = (params.mcpServers ?? []).find((m) => (m as { type?: string }).type === "http") as { url: string; headers: { name: string; value: string }[] } | undefined;
    if (http) mcp.set(sessionId, { url: http.url, headers: http.headers });
    return { sessionId };
  })
  .onRequest(acp.methods.agent.session.prompt, async ({ params, client }) => {
    const say = (t: string) => client.notify(acp.methods.client.session.update, { sessionId: params.sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: t } } });
    const asked = text(params.prompt as never);
    if (asked.startsWith("You are the reviewer")) {
      const path = /^diff --git a\/(.+?) b\//m.exec(asked)?.[1];
      const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)/m.exec(asked);
      const added = /^\+(?!\+\+)(.*)$/m.exec(asked)?.[1];
      if (!path || !hunk || added === undefined) {
        await say("Nothing to review.");
        return { stopReason: "end_turn" as const };
      }
      const good = await callTool(params.sessionId, { path, line: Number(hunk[1]), line_text: added, text: "Please add a test for this line." });
      const bad = await callTool(params.sessionId, { path: "not/in/the/diff.ts", line: 1, line_text: "x", text: "should be refused" });
      await say(`reviewed: ${good} | ${bad}`);
      return { stopReason: "end_turn" as const };
    }
    const probe = /^probe (write|read|sh) (.+)$/s.exec(asked.trim());
    if (probe) {
      const [, op, arg] = probe;
      let result = "ok";
      try {
        if (op === "write") writeFileSync(arg!, "probe\n");
        else if (op === "read") readFileSync(arg!);
        else execFileSync("/bin/sh", ["-c", arg!], { stdio: "ignore" });
      } catch (e) {
        result = `denied (${(e as NodeJS.ErrnoException).code ?? "failed"})`;
      }
      await say(`probe ${op} ${arg}: ${result}`);
      return { stopReason: "end_turn" as const, usage: await bill(client, params.sessionId) };
    }
    const slow = /^slow (\d+) (.*)$/s.exec(text(params.prompt as never).trim());
    if (slow) {
      await new Promise((r) => setTimeout(r, Number(slow[1])));
      await say(`echo: ${slow[2]}`);
      return { stopReason: "end_turn" as const, usage: await bill(client, params.sessionId) };
    }
    const m = /^write (\S+) (.+)$/s.exec(text(params.prompt as never).trim());
    if (!m) {
      await say(`echo: ${text(params.prompt as never)}`);
      return { stopReason: "end_turn" as const, usage: await bill(client, params.sessionId) };
    }
    const [, rel, content] = m;
    const cwd = cwds.get(params.sessionId) ?? process.cwd();
    const file = `${cwd}/${rel}`;
    const answer = await client.request(acp.methods.client.session.requestPermission, {
      sessionId: params.sessionId,
      toolCall: { toolCallId: `t${++n}`, title: `Write ${rel}`, kind: "edit", status: "pending", locations: [{ path: file }] },
      options: [
        { optionId: "allow", name: "Allow", kind: "allow_once" },
        { optionId: "deny", name: "Deny", kind: "reject_once" },
      ],
    });
    if (answer.outcome.outcome !== "selected" || answer.outcome.optionId !== "allow") {
      await say("Understood, I did not write anything.");
      return { stopReason: "end_turn" as const };
    }
    await client.request(acp.methods.client.fs.writeTextFile, { sessionId: params.sessionId, path: file, content: `${content}\n` });
    await say(`Wrote ${rel}.`);
    return { stopReason: "end_turn" as const };
  });

app.connect(acp.ndJsonStream(Writable.toWeb(process.stdout) as unknown as WritableStream<Uint8Array>, Readable.toWeb(process.stdin) as unknown as ReadableStream<Uint8Array>));
