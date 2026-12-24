import { describe, expect, test } from "vitest";
import type { ExternalSession } from "@maalem/protocol";
import { canRecover, filterSessions, groupByProject, linkableExternal, repoFor, totalCost, workspaceFor } from "./history";

const s = (id: string, o: Partial<ExternalSession> = {}): ExternalSession => ({ id, cwd: "/w/api", title: id, startedAt: 1, updatedAt: 1, ...o });
const all = [
  s("a", { title: "Login API", updatedAt: 5, costUsd: 1.5 }),
  s("b", { cwd: "/w/front", title: "Button", updatedAt: 9, costUsd: 0.25, remote: true, firstPrompt: "fix the button" }),
  s("c", { cwd: "/w/api", title: "Old", updatedAt: 2 }),
  s("d", { cwd: "/m/.maalem-worktrees/x", title: "In Maalem", inMaalem: true, updatedAt: 7 }),
];

describe("history page logic", () => {
  test("filters by text (title, prompt, folder), hides Maalem's own, keeps remote only", () => {
    const f = { query: "", hideMaalem: true, onlyRemote: false };
    expect(filterSessions(all, f).map((x) => x.id)).toEqual(["a", "b", "c"]);
    expect(filterSessions(all, { ...f, hideMaalem: false }).map((x) => x.id)).toHaveLength(4);
    expect(filterSessions(all, { ...f, query: "BUTTON" }).map((x) => x.id)).toEqual(["b"]);
    expect(filterSessions(all, { ...f, query: "w/api" }).map((x) => x.id)).toEqual(["a", "c"]);
    expect(filterSessions(all, { ...f, onlyRemote: true }).map((x) => x.id)).toEqual(["b"]);
  });
  test("groups by project, newest project first, with cost, and sums everything", () => {
    const g = groupByProject(filterSessions(all, { query: "", hideMaalem: true, onlyRemote: false }));
    expect(g.map((x) => [x.name, x.sessions.map((y) => y.id), x.costUsd])).toEqual([["front", ["b"], 0.25], ["api", ["a", "c"], 1.5]]);
    expect(totalCost(all)).toBe(1.75);
  });
  test("a project is a repository: its worktrees count with it", () => {
    const g = groupByProject([s("a", { repoId: "r1", cwd: "/w/api/.claude/worktrees/x", updatedAt: 3 }), s("b", { repoId: "r1", updatedAt: 2 }), s("c", { root: "/w/new", cwd: "/w/new/sub" }), s("d", { cwd: "/tmp/notes" })], [{ id: "r1", path: "/w/api" }]);
    expect(g.map((x) => [x.name, x.cwd, x.repoId, x.root, x.sessions.length])).toEqual([["api", "/w/api", "r1", undefined, 2], ["new", "/w/new", undefined, "/w/new", 1], ["notes", "/tmp/notes", undefined, undefined, 1]]);
  });
  test("what can be recovered, and the workspace it goes under", () => {
    expect([s("a"), s("b", { kept: true }), s("c", { inMaalem: true }), s("d", { maalemSession: "x" })].filter(canRecover).map((x) => x.id)).toEqual(["a"]);
    const ws = [{ id: "w1", repoIds: ["r1"] }, { id: "w2", repoIds: ["r1", "r2"] }];
    expect(workspaceFor(s("a", { repoId: "r1" }), ws, "w2")).toBe("w2");
    expect(workspaceFor(s("a", { repoId: "r1" }), ws, "w3")).toBe("w1");
    expect(workspaceFor(s("a"), ws, "w2")).toBe("w2");
    expect(workspaceFor(s("a"), ws)).toBeUndefined();
  });
  test("a session's folder maps to the most specific repository that contains it", () => {
    const repos = [{ id: "r1", path: "/w" }, { id: "r2", path: "/w/api" }, { id: "r3", path: "/w/api-old" }];
    expect(repoFor("/w/api", repos)).toBe("r2");
    expect(repoFor("/w/api/sub", repos)).toBe("r2");
    expect(repoFor("/w/api-old", repos)).toBe("r3");
    expect(repoFor("/elsewhere", repos)).toBeUndefined();
  });
});

describe("linkableExternal", () => {
  const s = (id: string, updatedAt: number, extra: Partial<ExternalSession> = {}): ExternalSession => ({ id, cwd: "/p", title: id, startedAt: 0, updatedAt, ...extra });
  test("leaves out what Maalem already shows, most recent first, capped", () => {
    const all = [s("old", 1), s("adopted", 5, { maalemSession: "m1" }), s("own", 4, { inMaalem: true }), s("new", 3), s("mid", 2)];
    expect(linkableExternal(all).map((x) => x.id)).toEqual(["new", "mid", "old"]);
    expect(linkableExternal(all, 1).map((x) => x.id)).toEqual(["new"]);
  });
});
