import { timingSafeEqual } from "node:crypto";
import type http from "node:http";

/** The few MCP (JSON-RPC over HTTP) methods an agent needs to discover and call our tools. */
export interface McpTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}
export interface McpHandler {
  tools: McpTool[];
  /** Resolve the calling session from the URL; null = unknown session. */
  authorize(sessionId: string, bearer: string): boolean;
  call(sessionId: string, tool: string, args: Record<string, unknown>): Promise<string>;
}

export class ToolError extends Error {}

const SUPPORTED = ["2025-06-18", "2025-03-26", "2024-11-05"];
const MAX_BODY = 512 * 1024;

type Rpc = { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> };

export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Answer one JSON-RPC message; undefined = notification (no response body). */
export async function handleRpc(msg: Rpc, sessionId: string, h: McpHandler): Promise<object | undefined> {
  const reply = (result: unknown) => ({ jsonrpc: "2.0", id: msg.id ?? null, result });
  const fail = (code: number, message: string) => ({ jsonrpc: "2.0", id: msg.id ?? null, error: { code, message } });
  if (msg.id === undefined) return undefined; // notifications/initialized, notifications/cancelled, …
  switch (msg.method) {
    case "initialize": {
      const asked = String(msg.params?.protocolVersion ?? "");
      return reply({
        protocolVersion: SUPPORTED.includes(asked) ? asked : SUPPORTED[0],
        capabilities: { tools: {} },
        serverInfo: { name: "maalem", version: "0.0.0" },
      });
    }
    case "ping":
      return reply({});
    case "tools/list":
      return reply({ tools: h.tools });
    case "tools/call": {
      const name = String(msg.params?.name ?? "");
      if (!h.tools.some((t) => t.name === name)) return fail(-32602, `unknown tool ${name}`);
      const args = (msg.params?.arguments ?? {}) as Record<string, unknown>;
      try {
        return reply({ content: [{ type: "text", text: await h.call(sessionId, name, args) }] });
      } catch (err) {
        // Tool failures are results the model can read and react to, not protocol errors.
        const text = err instanceof ToolError ? err.message : "internal error";
        if (!(err instanceof ToolError)) console.error(`[mcp ${sessionId}] ${name}:`, err);
        return reply({ content: [{ type: "text", text }], isError: true });
      }
    }
    default:
      return fail(-32601, `method not found: ${msg.method}`);
  }
}

/** HTTP front: POST /mcp/<sessionId> with `Authorization: Bearer <token>`. Replies with plain JSON (no SSE stream). */
export async function serveMcp(req: http.IncomingMessage, res: http.ServerResponse, h: McpHandler): Promise<void> {
  const send = (status: number, body?: object) => {
    res.writeHead(status, body ? { "content-type": "application/json" } : {});
    res.end(body ? JSON.stringify(body) : undefined);
  };
  const sessionId = decodeURIComponent((req.url ?? "").split("?")[0]!.split("/")[2] ?? "");
  const bearer = /^Bearer (.+)$/.exec(String(req.headers.authorization ?? ""))?.[1] ?? "";
  if (!sessionId || !h.authorize(sessionId, bearer)) return send(401, { error: "unauthorized" });
  // The daemon only serves its own loopback address: refuse a forged Host (DNS rebinding).
  if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(String(req.headers.host ?? ""))) return send(403, { error: "bad host" });
  if (req.method !== "POST") return send(405, { error: "POST only" });

  let raw = "";
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > MAX_BODY) return send(413, { error: "too large" });
  }
  let body: Rpc | Rpc[];
  try {
    body = JSON.parse(raw);
  } catch {
    return send(400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } });
  }
  if (Array.isArray(body)) {
    const out = (await Promise.all(body.map((m) => handleRpc(m, sessionId, h)))).filter(Boolean) as object[];
    return out.length ? send(200, out as unknown as object) : send(202);
  }
  const out = await handleRpc(body, sessionId, h);
  return out ? send(200, out) : send(202);
}
