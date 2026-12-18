// A tiny ACP agent with no model behind it, to prove that the core works with something that is not Claude.
// Prompt "write <path> <text>": asks permission, writes the file through the client, answers in a message.
// Prompt "slow <ms> <text>": waits, then echoes (a turn that lasts, to test queueing). Anything else is echoed. It speaks ACP over stdio like any other agent: run it as `bun packages/daemon/fixtures/scripted-agent.ts`.
import { Readable, Writable } from "node:stream";
import * as acp from "@agentclientprotocol/sdk";

let n = 0;
const cwds = new Map<string, string>();
const text = (blocks: { type: string; text?: string }[]) => blocks.map((b) => (b.type === "text" ? b.text ?? "" : "")).join("");

const app = acp
  .agent({ name: "scripted-agent" })
  .onRequest(acp.methods.agent.initialize, () => ({
    protocolVersion: acp.PROTOCOL_VERSION,
    agentInfo: { name: "scripted-agent", version: "0.0.1" },
    agentCapabilities: {},
  }))
  .onRequest(acp.methods.agent.session.new, ({ params }) => {
    const sessionId = `scripted-${++n}`;
    cwds.set(sessionId, params.cwd);
    return { sessionId };
  })
  .onRequest(acp.methods.agent.session.prompt, async ({ params, client }) => {
    const say = (t: string) => client.notify(acp.methods.client.session.update, { sessionId: params.sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: t } } });
    const slow = /^slow (\d+) (.*)$/s.exec(text(params.prompt as never).trim());
    if (slow) {
      await new Promise((r) => setTimeout(r, Number(slow[1])));
      await say(`echo: ${slow[2]}`);
      return { stopReason: "end_turn" as const };
    }
    const m = /^write (\S+) (.+)$/s.exec(text(params.prompt as never).trim());
    if (!m) {
      await say(`echo: ${text(params.prompt as never)}`);
      return { stopReason: "end_turn" as const };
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
