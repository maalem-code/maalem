import { describe, expect, test } from "bun:test";
import type { RepoInfo, WorkspaceInfo } from "@maalem/protocol";
import { DEFAULT_WORKSPACE_NAME, WorkspaceService, type WorkspaceDeps } from "./workspaces.js";

function world(repos: string[] = ["a", "b", "c"], usage: ReturnType<WorkspaceDeps["usage"]> = { sessions: [], tasks: 0 }) {
  const ws: WorkspaceInfo[] = [];
  let n = 0;
  let changes = 0;
  const repoList = repos.map((id) => ({ id, name: `repo-${id}`, path: `/r/${id}`, createdAt: 1 }) as RepoInfo);
  const deps: WorkspaceDeps = {
    listWorkspaces: () => ws.map((w) => ({ ...w, repoIds: [...w.repoIds] })),
    listRepos: () => repoList,
    insertWorkspace: (w) => void ws.push({ ...w, repoIds: [] } as WorkspaceInfo),
    addWorkspaceRepo: (id, r) => void ws.find((w) => w.id === id)!.repoIds.push(r),
    renameWorkspace: (id, name) => void (ws.find((w) => w.id === id)!.name = name),
    removeWorkspaceRepo: (id, r) => {
      const w = ws.find((x) => x.id === id)!;
      w.repoIds = w.repoIds.filter((x) => x !== r);
    },
    deleteWorkspace: (id) => void ws.splice(ws.findIndex((w) => w.id === id), 1),
    usage: () => usage,
    changed: () => void changes++,
    newId: () => `w${++n}`,
    now: () => 100,
  };
  return { svc: new WorkspaceService(deps), ws, changes: () => changes };
}

describe("WorkspaceService", () => {
  test("create refuses a name that exists and tells the pages", () => {
    const { svc, changes } = world();
    expect(svc.create("Team").name).toBe("Team");
    expect(changes()).toBe(1);
    expect(() => svc.create("Team")).toThrow('a workspace named "Team" already exists');
    expect(changes()).toBe(1);
  });
  test("rename may keep its own name but not take another's", () => {
    const { svc } = world();
    const a = svc.create("A");
    svc.create("B");
    expect(() => svc.rename(a.id, "B")).toThrow("already exists");
    svc.rename(a.id, "A"); // itself
    svc.rename(a.id, "A2");
    expect(svc.byId(a.id).name).toBe("A2");
    expect(() => svc.rename("nope", "X")).toThrow("unknown workspace");
  });
  test("a workspace with sessions or tasks cannot be deleted; an empty one can", () => {
    expect(() => {
      const { svc } = world(["a"], { sessions: [{ repoIds: ["a"] }], tasks: 0 });
      svc.delete(svc.create("W").id);
    }).toThrow("still has sessions or tasks");
    expect(() => {
      const { svc } = world(["a"], { sessions: [], tasks: 1 });
      svc.delete(svc.create("W").id);
    }).toThrow("still has sessions or tasks");
    const { svc, ws } = world();
    svc.delete(svc.create("W").id);
    expect(ws).toEqual([]);
  });
  test("a repository a session mounts cannot be removed from its workspace", () => {
    const { svc } = world(["a", "b"], { sessions: [{ repoIds: ["a"] }], tasks: 0 });
    const w = svc.create("W");
    svc.addRepo(w.id, "a");
    svc.addRepo(w.id, "b");
    expect(() => svc.removeRepo(w.id, "a")).toThrow("uses this repository");
    svc.removeRepo(w.id, "b");
    expect(svc.byId(w.id).repoIds).toEqual(["a"]);
  });
  describe("forRepos (callers that predate workspaces)", () => {
    test("reuses the tightest workspace that holds every repository", () => {
      const { svc, ws } = world();
      const wide = svc.create("wide");
      ["a", "b", "c"].forEach((r) => svc.addRepo(wide.id, r));
      const tight = svc.create("tight");
      ["a", "b"].forEach((r) => svc.addRepo(tight.id, r));
      expect(svc.forRepos(["a"])).toBe(tight.id);
      expect(svc.forRepos(["a", "c"])).toBe(wide.id);
      expect(ws).toHaveLength(2);
    });
    test("otherwise makes one named after the repositories, without ever colliding", () => {
      const { svc } = world();
      const first = svc.forRepos(["a", "b"]);
      expect(svc.byId(first).name).toBe("repo-a + repo-b");
      expect(svc.byId(first).repoIds).toEqual(["a", "b"]);
      const other = svc.create("x");
      expect(svc.forRepos(["a", "b"])).toBe(first); // fits now: no duplicate
      expect(other.id).not.toBe(first);
      const taken = world();
      taken.svc.create("repo-c");
      expect(taken.svc.byId(taken.svc.forRepos(["c"])).name).toBe("repo-c (2)");
    });
    test("an empty list gets the fallback name, then a numbered one", () => {
      const { svc } = world();
      expect(svc.byId(svc.forRepos([])).name).toBe(DEFAULT_WORKSPACE_NAME);
      expect(svc.forRepos([])).toBe(svc.forRepos([])); // an empty set fits any workspace: the existing one
      expect(svc.byId(svc.forRepos([], "Named")).name).toBe(DEFAULT_WORKSPACE_NAME);
    });
  });
});
