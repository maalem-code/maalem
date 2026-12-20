import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Coordinator } from "./coordination.js";
import { handleRpc, type McpHandler } from "./mcp.js";
import type { Session } from "./session.js";
import { Store } from "./store.js";

const NOW = Date.now();

function setup() {
  const store = new Store(mkdtempSync(path.join(os.tmpdir(), "maalem-coord-")));
  store.workspaces.insertRepo({ id: "r1", name: "back", path: "/b", createdAt: 1 });
  store.workspaces.insertRepo({ id: "r2", name: "front", path: "/f", createdAt: 1 });
  for (const [id, title] of [["t1", "Login"], ["t2", "Other"]] as const) store.tasks.insertTask({ id, title, description: "", status: "open", repoIds: [], createdAt: 1 });
  const prompts: Record<string, string[]> = {};
  const notes: Record<string, { kind: string; data: unknown }[]> = {};
  const mk = (id: string, taskId: string | undefined, repo: string, state = "idle", workspaceId?: string) => {
    store.sessions.insertSession({ id, repo_root: "/x", worktree_dir: "/w", branch: "b", base: "a", title: `S-${id}`, state: "idle", acp_session_id: null, mode: null, created_at: NOW, updated_at: NOW, cwd: null, task_id: taskId ?? null });
    return {
      id, taskId, workspaceId, title: `S-${id}`, state, mounts: [{ name: repo }],
      note: (kind: string, data: unknown) => void (notes[id] ??= []).push({ kind, data }),
      prompt: async (text: string, accepted?: () => void) => {
        (prompts[id] ??= []).push(text);
        accepted?.();
      },
    } as unknown as Session & { state: string };
  };
  const sess: Record<string, Session & { state: string }> = {
    a: mk("a", "t1", "back"),
    b: mk("b", "t1", "front"),
    c: mk("c", "t2", "back"),
    solo: mk("solo", undefined, "back"),
    away: mk("away", undefined, "back", "idle", "w2"), // another workspace
  };
  const flags = { direct: false };
  const changes: string[] = [];
  const coord = new Coordinator({
    store,
    session: (id) => sess[id],
    sessions: () => Object.values(sess),
    taskTitle: (id) => (id === "t1" ? "Login" : "Other"),
    changed: (w) => changes.push(Object.keys(w).join(",")),
    proposeComment: async () => undefined,
    workspaceName: (id) => (id === "w2" ? "Elsewhere" : undefined),
    directBetweenLinked: () => flags.direct,
    baseUrl: "http://127.0.0.1:1",
  });
  return { store, sess, coord, prompts, changes, notes, flags };
}
const tick = () => new Promise((r) => setTimeout(r, 5));

describe("MCP JSON-RPC", () => {
  const h: McpHandler = {
    tools: [{ name: "echo", description: "", inputSchema: {} }],
    authorize: () => true,
    call: async (_s, tool, args) => {
      if (args.boom) throw new Error("secret internals");
      return `${tool}:${JSON.stringify(args)}`;
    },
  };
  test("initialize echoes a supported protocol version, lists tools, ignores notifications", async () => {
    const init = (await handleRpc({ id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } }, "s", h)) as any;
    expect(init.result.protocolVersion).toBe("2025-03-26");
    expect(init.result.capabilities.tools).toBeDefined();
    expect(((await handleRpc({ id: 2, method: "initialize", params: { protocolVersion: "1999" } }, "s", h)) as any).result.protocolVersion).toBe("2025-06-18");
    expect(((await handleRpc({ id: 3, method: "tools/list" }, "s", h)) as any).result.tools).toHaveLength(1);
    expect(await handleRpc({ method: "notifications/initialized" }, "s", h)).toBeUndefined();
  });
  test("tool failures are results; internal errors do not leak details", async () => {
    const ok = (await handleRpc({ id: 4, method: "tools/call", params: { name: "echo", arguments: { a: 1 } } }, "s", h)) as any;
    expect(ok.result.content[0].text).toBe('echo:{"a":1}');
    const bad = (await handleRpc({ id: 5, method: "tools/call", params: { name: "echo", arguments: { boom: 1 } } }, "s", h)) as any;
    expect(bad.result.isError).toBe(true);
    expect(bad.result.content[0].text).toBe("internal error");
    expect(((await handleRpc({ id: 6, method: "tools/call", params: { name: "nope" } }, "s", h)) as any).error.code).toBe(-32602);
    expect(((await handleRpc({ id: 7, method: "weird" }, "s", h)) as any).error.code).toBe(-32601);
  });
});

describe("Coordinator: reviewer sessions", () => {
  test("only a reviewer can comment, and a reviewer has no other tool", async () => {
    const { coord, sess } = setup();
    (sess.a as any).reviewOf = "b";
    const asked: string[] = [];
    (coord as any).host.proposeComment = async (_r: unknown, c: { path: string }) => (asked.push(c.path), c.path === "bad.ts" ? "not a file of the diff" : undefined);
    const args = { path: "x.ts", line: 3, line_text: "const a = 1", text: "why a constant?" };
    await expect(coord.call("b", "review_comment", args)).rejects.toThrow("Only a reviewer session");
    expect(await coord.call("a", "review_comment", args)).toContain("Recorded");
    await expect(coord.call("a", "review_comment", { ...args, path: "bad.ts" })).rejects.toThrow("not a file of the diff");
    await expect(coord.call("a", "review_comment", { ...args, line: 0 })).rejects.toThrow("positive integer");
    await expect(coord.call("a", "peers", {})).rejects.toThrow("only has review_comment");
    expect(asked).toEqual(["x.ts", "bad.ts"]);
  });
});

describe("Coordinator: messages", () => {
  test("a session outside a task still has peers (its workspace), but no contract", async () => {
    const { coord } = setup();
    const peers = await coord.call("solo", "peers", {});
    expect(peers).toContain("id: a");
    expect(peers).toContain("id: away");
    await expect(coord.call("solo", "contract_get", {})).rejects.toThrow("not attached to a task");
    await expect(coord.call("solo", "contract_propose", { content: "x", summary: "y" })).rejects.toThrow("not attached to a task");
  });
  test("peers lists every workspace (its own first) and says who shares the task; recipients are validated", async () => {
    const { coord, sess } = setup();
    const peers = await coord.call("a", "peers", {});
    expect(peers).toMatch(/id: b .*same task/);
    expect(peers).toMatch(/id: c \|[^\n]*$/m);
    expect(peers.split("\n").find((l) => l.includes("id: c"))).not.toContain("same task");
    const away = peers.split("\n").findIndex((l) => l.includes("id: away"));
    expect(peers.split("\n")[away]).toContain("other workspace: Elsewhere");
    expect(away).toBe(peers.split("\n").length - 1); // sessions of the other workspace come last
    (sess.c as any).state = "closed";
    expect(await coord.call("a", "peers", {})).not.toContain("id: c");
    expect(await coord.call("a", "send_message", { to: "away", text: "hi" })).toContain("Queued"); // any workspace, still approved by a human
    await expect(coord.call("a", "send_message", { to: "a", text: "hi" })).rejects.toThrow("Unknown recipient"); // self
    await expect(coord.call("a", "send_message", { to: "zzz", text: "hi" })).rejects.toThrow("Unknown recipient");
    await expect(coord.call("a", "send_message", { to: "b", text: "  " })).rejects.toThrow("required");
    await expect(coord.call("a", "send_message", { to: "b", text: "x".repeat(20_001) })).rejects.toThrow("too long");
  });
  test("nothing is delivered before approval; approval delivers the (edited) text to the recipient only", async () => {
    const { coord, store, prompts } = setup();
    await coord.call("a", "send_message", { to: "b", text: "POST /login returns {token}" });
    await tick();
    expect(prompts.b).toBeUndefined();
    expect(store.coordination.listHandoffs()[0]!.status).toBe("pending");
    coord.decide(store.coordination.listHandoffs()[0]!.id, "approve", "POST /login returns {token, expiresAt}");
    await tick();
    expect(prompts.b).toHaveLength(1);
    expect(prompts.b![0]).toContain("expiresAt");
    expect(prompts.b![0]).toContain("approved by the human");
    expect(prompts.a).toBeUndefined();
    expect(store.coordination.pendingInbox("b")).toHaveLength(0); // marked delivered
    expect(() => coord.decide(store.coordination.listHandoffs()[0]!.id, "approve")).toThrow("already decided");
  });
  test("the audit entry is written with the decision: if it fails, the proposal stays pending", async () => {
    const { coord, store, prompts } = setup();
    await coord.call("a", "send_message", { to: "b", text: "hello" });
    const id = store.coordination.listHandoffs()[0]!.id;
    expect(() => coord.decide(id, "approve", undefined, undefined, "u1", () => { throw new Error("log full"); })).toThrow("log full");
    expect(store.coordination.listHandoffs()[0]!.status).toBe("pending");
    await tick();
    expect(prompts.b).toBeUndefined();
    const seen: string[] = [];
    coord.decide(id, "approve", undefined, undefined, "u1", (h) => void seen.push(h.id));
    expect(seen).toEqual([id]);
    expect(store.coordination.listHandoffs()[0]!.status).toBe("approved");
  });
  test("a rejection tells the sender, with the reason, and sends nothing to the recipient", async () => {
    const { coord, store, prompts } = setup();
    await coord.call("a", "send_message", { to: "b", text: "drop the table" });
    coord.decide(store.coordination.listHandoffs()[0]!.id, "reject", undefined, "too risky");
    await tick();
    expect(prompts.b).toBeUndefined();
    expect(prompts.a![0]).toContain("rejected");
    expect(prompts.a![0]).toContain("too risky");
  });
  test("a busy recipient keeps the message queued until it is free; nothing is lost", async () => {
    const { coord, store, sess, prompts } = setup();
    sess.b!.state = "working";
    await coord.call("a", "send_message", { to: "b", text: "later" });
    coord.decide(store.coordination.listHandoffs()[0]!.id, "approve");
    await tick();
    expect(prompts.b).toBeUndefined();
    expect(store.coordination.pendingInbox("b")).toHaveLength(1);
    sess.b!.state = "idle";
    await coord.deliver(sess.b!);
    expect(prompts.b).toHaveLength(1);
    expect(store.coordination.pendingInbox("b")).toHaveLength(0);
  });
  test("several queued messages arrive as one prompt", async () => {
    const { coord, store, sess, prompts } = setup();
    sess.b!.state = "working";
    for (const t of ["one", "two"]) await coord.call("a", "send_message", { to: "b", text: t });
    for (const h of store.coordination.listHandoffs()) coord.decide(h.id, "approve");
    sess.b!.state = "idle";
    await coord.deliver(sess.b!);
    expect(prompts.b).toHaveLength(1);
    expect(prompts.b![0]).toContain("one");
    expect(prompts.b![0]).toContain("two");
  });
  test("a session cannot flood the human: pending proposals are capped", async () => {
    const { coord } = setup();
    for (let i = 0; i < 10; i++) await coord.call("a", "send_message", { to: "b", text: `m${i}` });
    await expect(coord.call("a", "send_message", { to: "b", text: "one more" })).rejects.toThrow("Too many proposals");
  });
});

describe("Coordinator: messages between sessions without a task", () => {
  test("a message between workspace peers is proposed (no task), and approval delivers it", async () => {
    const { coord, store, prompts } = setup();
    await coord.call("solo", "send_message", { to: "c", text: "ping" });
    const h = store.coordination.listHandoffs()[0]!;
    expect(h.taskId).toBeUndefined();
    expect(h.kind).toBe("message");
    expect(prompts.c).toBeUndefined();
    coord.decide(h.id, "approve");
    await tick();
    expect(prompts.c![0]).toContain("ping");
  });
});

describe("Coordinator: linked sessions", () => {
  const link = (store: Store, from: string, to: string, kind: "related" | "continues" | "depends-on" = "continues") => {
    if (!store.workspaces.listWorkspaces().some((w) => w.id === "w")) store.workspaces.insertWorkspace({ id: "w", name: "w", createdAt: 1 });
    store.governance.addLink({ id: "l1", workspaceId: "w", from: { kind: "maalem", id: from }, to: { kind: "maalem", id: to }, kind, createdAt: 1 });
  };
  test("peers says how a linked session relates, from either end", async () => {
    const { coord, store } = setup();
    link(store, "solo", "c");
    expect(await coord.call("solo", "peers", {})).toContain("linked: you continue it");
    expect(await coord.call("c", "peers", {})).toContain("linked: it continues you");
  });
  test("a link alone does not skip the approval", async () => {
    const { coord, store, prompts } = setup();
    link(store, "solo", "c");
    expect(await coord.call("solo", "send_message", { to: "c", text: "hi" })).toContain("Queued");
    await tick();
    expect(prompts.c).toBeUndefined();
  });
  test("with the workspace setting on, linked sessions talk directly, with a trace on both; unlinked ones still wait", async () => {
    const { coord, store, prompts, notes, flags } = setup();
    flags.direct = true;
    link(store, "solo", "c");
    expect(await coord.call("solo", "send_message", { to: "c", text: "direct hello" })).toContain("Delivered");
    await tick();
    expect(prompts.c![0]).toContain("direct hello");
    expect(prompts.c![0]).toContain("linked");
    expect(notes.solo![0]).toMatchObject({ kind: "message_sent" });
    expect(notes.c![0]).toMatchObject({ kind: "message_received" });
    expect(store.coordination.listHandoffs()).toHaveLength(0);
    expect(await coord.call("solo", "send_message", { to: "a", text: "not linked" })).toContain("Queued");
    expect(store.coordination.listHandoffs()).toHaveLength(1);
  });
});

describe("Coordinator: contract", () => {
  test("starts empty; a proposal changes nothing until approved, then peers are told", async () => {
    const { coord, store, prompts } = setup();
    expect(await coord.call("a", "contract_get", {})).toContain("No contract yet");
    await coord.call("a", "contract_propose", { content: "GET /users -> User[]", summary: "add users" });
    expect(store.coordination.contractVersions("t1")).toHaveLength(0);
    coord.decide(store.coordination.listHandoffs()[0]!.id, "approve");
    await tick();
    const v = store.coordination.contractVersions("t1");
    expect(v).toHaveLength(1);
    expect(v[0]).toMatchObject({ version: 1, author: "a", summary: "add users" });
    expect(prompts.b![0]).toContain("version 1");
    expect(prompts.a![0]).toContain("approved as version 1"); // proposer told, not as a peer broadcast
    expect(prompts.c).toBeUndefined(); // other task untouched
    expect(await coord.call("b", "contract_get", {})).toContain("GET /users");
  });
  test("the human can edit the proposal before approving; history is append-only", async () => {
    const { coord, store } = setup();
    coord.saveContract("t1", "v1 text", "first", false);
    await coord.call("b", "contract_propose", { content: "v2 proposal", summary: "p" });
    const h = store.coordination.listHandoffs()[0]!;
    expect(h.baseVersion).toBe(1);
    coord.decide(h.id, "approve", "v2 edited by human");
    const versions = store.coordination.contractVersions("t1");
    expect(versions.map((x) => x.content)).toEqual(["v1 text", "v2 edited by human"]);
    expect(versions[1]!.author).toBe("b");
  });
  test("a human save notifies peers only when asked", async () => {
    const { coord, prompts } = setup();
    coord.saveContract("t1", "quiet", "", false);
    await tick();
    expect(prompts.a).toBeUndefined();
    coord.saveContract("t1", "loud", "important", true);
    await tick();
    expect(prompts.a![0]).toContain("version 2");
    expect(prompts.b![0]).toContain("version 2");
    expect(prompts.c).toBeUndefined();
  });
});

describe("Coordinator: access", () => {
  test("bearer token is per session and checked", () => {
    const { coord } = setup();
    const cfg = coord.mcpServer("a");
    const token = cfg.headers[0]!.value.replace("Bearer ", "");
    expect(cfg.url).toBe("http://127.0.0.1:1/mcp/a");
    expect(cfg.name).toMatch(/^maalem_[0-9a-f]{8}$/);
    expect(coord.authorize("a", token)).toBe(true);
    expect(coord.authorize("b", token)).toBe(false); // another session's endpoint
    expect(coord.authorize("a", "wrong")).toBe(false);
    expect(coord.authorize("a", "")).toBe(false);
    expect(coord.authorize("ghost", token)).toBe(false);
    expect(coord.mcpServer("a").headers[0]!.value).toBe(cfg.headers[0]!.value); // stable across restarts of the agent
    coord.forget("a");
    expect(coord.authorize("a", token)).toBe(false);
  });
  test("own-tool detection looks at the tool name only", () => {
    const { coord } = setup();
    expect(coord.isOwnTool({ toolCall: { title: `${coord.serverName}: send_message` } })).toBe(true);
    expect(coord.isOwnTool({ toolCall: { title: "x" } }, `mcp__${coord.serverName}__peers`)).toBe(true);
    expect(coord.isOwnTool({ toolCall: { title: `${coord.serverName}: peers` } }, "mcp__other__peers")).toBe(false);
    expect(coord.isOwnTool({ toolCall: { title: `Bash ${coord.serverName}: x` } })).toBe(false); // name inside other text
    expect(coord.isOwnTool({ toolCall: { title: "Bash" } })).toBe(false);
    expect(coord.isOwnTool({ toolCall: { title: null } })).toBe(false);
  });
});
