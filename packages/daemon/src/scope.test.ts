import { describe, expect, test } from "bun:test";
import type { ServerMessage, SessionSummary, TaskInfo } from "@maalem/protocol";
import { type ScopeLookup, scopeMessage } from "./scope.js";

const look: ScopeLookup = {
  sessionWorkspace: (id) => ({ s1: "wA", s2: "wB", legacy: undefined } as Record<string, string | undefined>)[id],
  taskWorkspace: (id) => ({ t1: "wA", t2: "wB" } as Record<string, string | undefined>)[id],
};
const ev = (session: string): ServerMessage => ({ t: "event", session, ev: { seq: 1, kind: "update", data: {}, ts: 0 } as never });

describe("scopeMessage", () => {
  test("a page without scope sees everything", () => {
    expect(scopeMessage(ev("s2"), undefined, look)).not.toBeNull();
  });
  test("session data of another workspace never reaches the page", () => {
    expect(scopeMessage(ev("s1"), "wA", look)).not.toBeNull();
    expect(scopeMessage(ev("s2"), "wA", look)).toBeNull();
    expect(scopeMessage({ t: "diff", session: "s2", parts: [] }, "wA", look)).toBeNull();
    expect(scopeMessage({ t: "comments", session: "s2", list: [] }, "wA", look)).toBeNull();
    expect(scopeMessage({ t: "delivery", taskId: "t2", items: [] }, "wA", look)).toBeNull();
    expect(scopeMessage({ t: "contract", taskId: "t2", versions: [] }, "wA", look)).toBeNull();
  });
  test("sessions from before workspaces existed stay visible", () => {
    expect(scopeMessage(ev("legacy"), "wA", look)).not.toBeNull();
  });
  test("lists are trimmed to the workspace", () => {
    const sessions = scopeMessage({ t: "sessions", list: [{ id: "s1", workspaceId: "wA" }, { id: "s2", workspaceId: "wB" }] as SessionSummary[] }, "wA", look);
    expect(sessions && sessions.t === "sessions" && sessions.list.map((s) => s.id)).toEqual(["s1"]);
    const tasks = scopeMessage({ t: "tasks", list: [{ id: "t1", workspaceId: "wA" }, { id: "t2", workspaceId: "wB" }] as TaskInfo[] }, "wA", look);
    expect(tasks && tasks.t === "tasks" && tasks.list.map((t) => t.id)).toEqual(["t1"]);
    const handoffs = scopeMessage({ t: "handoffs", list: [{ id: "h1", taskId: "t1" }, { id: "h2", taskId: "t2" }] as never }, "wA", look);
    expect(handoffs && handoffs.t === "handoffs" && handoffs.list.map((h) => h.id)).toEqual(["h1"]);
  });
  test("an empty scope (workspace not known yet) shows no workspace's data", () => {
    expect(scopeMessage(ev("s1"), "", look)).toBeNull();
    expect(scopeMessage({ t: "repos", list: [] }, "", look)).not.toBeNull();
  });
  test("every message about a session is filtered, including previews, files and API tools", () => {
    const msgs: ServerMessage[] = [
      { t: "preview", session: "s2", mine: [], others: [], docker: { ok: false, reason: "" } },
      { t: "container_logs", session: "s2", container: "c", text: "" },
      { t: "api_spec", session: "s2", source: "x", spec: {} as never },
      { t: "api_response", session: "s2", id: "1" },
      { t: "files", session: "s2", files: [] },
      { t: "file", session: "s2", path: "a", content: "", truncated: false, binary: false },
    ];
    for (const m of msgs) {
      expect(scopeMessage(m, "wA", look)).toBeNull();
      expect(scopeMessage({ ...m, session: "s1" } as ServerMessage, "wA", look)).not.toBeNull();
    }
  });
  test("what is kept covers every workspace: it is not trimmed here, the app sends it to admins only", () => {
    const m: ServerMessage = { t: "kept", list: [{ agent: "a", id: "x", cwd: "/w", title: "x", startedAt: 1, updatedAt: 1, keptAt: 1, workspaceId: "wB" }] };
    expect(scopeMessage(m, "wA", look)).toEqual(m);
  });
  test("an unclassified message is dropped, not leaked", () => {
    expect(scopeMessage({ t: "brand_new" } as never, "wA", look)).toBeNull();
  });
});
