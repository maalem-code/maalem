import { describe, expect, test } from "bun:test";
import type { Recipe, RepoInfo, TaskInfo, UserInfo, WorkspaceInfo } from "@maalem/protocol";
import { kickOff, planStart, startSessions, type PlanDeps, type StartRequest, type StartedSession } from "./start-sessions.js";

const admin = { id: "root", name: "Root", role: "admin" } as UserInfo;
const member = { id: "ana", name: "Ana", role: "member" } as UserInfo;
const repo = (id: string): RepoInfo => ({ id, name: id, path: `/r/${id}`, createdAt: 1 });
const ws: WorkspaceInfo = { id: "w1", name: "W", repoIds: ["a", "b"], createdAt: 1 } as WorkspaceInfo;
const task = (o: Partial<TaskInfo> = {}): TaskInfo => ({ id: "t1", title: "T", description: "", status: "open", repoIds: ["a"], createdAt: 1, workspaceId: "w1", ...o });
const recipe = (o: Partial<Recipe> = {}): Recipe => ({ id: "rc", workspaceId: "w1", name: "Fix", createdAt: 1, ...o });
const provider = (o: object = {}) => ({ id: "x", label: "X", launch: () => ({ command: "x", args: [] }), ...o });

const deps = (o: { tasks?: TaskInfo[]; recipes?: Recipe[]; provider?: PlanDeps["provider"] } = {}): PlanDeps => ({
  tasks: () => o.tasks ?? [task()],
  repos: () => [repo("a"), repo("b"), repo("c")],
  recipes: () => o.recipes ?? [],
  workspaceById: (id) => {
    if (id !== "w1") throw new Error(`unknown workspace ${id}`);
    return ws;
  },
  registerRepo: async (p) => repo(p.split("/").pop()!),
  defaultRepo: "",
  provider: (id) => (id === "claude-code" || id === "other" ? (provider({ id }) as never) : undefined),
  ...(o.provider ? { provider: o.provider } : {}),
});
const req = (o: Partial<StartRequest> = {}) => ({ t: "create", ...o }) as StartRequest;

describe("planStart", () => {
  test("a workspace without repositories picked mounts all of its repositories", async () => {
    const plan = await planStart(req({ workspaceId: "w1" }), member, deps());
    expect(plan.repos.map((r) => r.id)).toEqual(["a", "b"]);
    expect(plan.racers).toEqual([{ agent: "claude-code", model: undefined }]);
    expect(plan.isRace).toBe(false);
  });
  test("a task decides the repositories and the workspace", async () => {
    const plan = await planStart(req({ taskId: "t1" }), member, deps());
    expect(plan.repos.map((r) => r.id)).toEqual(["a"]);
    expect(plan.workspace?.id).toBe("w1");
  });
  test("refuses what does not exist or does not fit", async () => {
    await expect(planStart(req({ taskId: "nope" }), member, deps())).rejects.toThrow("unknown task");
    await expect(planStart(req({ workspaceId: "w1", repoIds: ["c"] }), member, deps())).rejects.toThrow("not in the workspace");
    await expect(planStart(req({ workspaceId: "w1", repoIds: ["a", "a"] }), member, deps())).rejects.toThrow("only be mounted once");
    await expect(planStart(req({ workspaceId: "w1", repoIds: ["zzz"] }), member, deps())).rejects.toThrow("unknown repository");
    await expect(planStart(req({}), member, deps())).rejects.toThrow("choose a workspace");
    await expect(planStart(req({ taskId: "t1", workspaceId: "w2" }), member, deps({ tasks: [task()] }))).rejects.toThrow("unknown workspace");
    await expect(planStart(req({ workspaceId: "w1", agent: "ghost" }), member, deps())).rejects.toThrow('unknown agent "ghost"');
  });
  test("an agent that says it is unavailable is refused with its reason", async () => {
    const d = deps({ provider: () => provider({ availability: async () => ({ ok: false, reason: "not signed in" }) }) as never });
    await expect(planStart(req({ workspaceId: "w1" }), member, d)).rejects.toThrow("X is not available: not signed in");
  });
  test("a race needs a prompt and gives every racer the same one", async () => {
    const racers = [{ agent: "claude-code" }, { agent: "other" }];
    await expect(planStart(req({ workspaceId: "w1", racers }), member, deps())).rejects.toThrow("needs a prompt");
    const plan = await planStart(req({ workspaceId: "w1", racers, prompt: "go" }), member, deps());
    expect(plan.isRace).toBe(true);
    expect(plan.racers).toHaveLength(2);
    expect(plan.prompt).toBe("go");
  });
  test("a recipe fills what the request leaves out; the request wins", async () => {
    const r = recipe({ agent: "other", model: "big", prompt: "Fix: {{input}}", taskTitle: "Fix {{input}}" });
    const plan = await planStart(req({ workspaceId: "w1", recipeId: "rc", input: "bug 7" }), member, deps({ recipes: [r] }));
    expect(plan).toMatchObject({ prompt: "Fix: bug 7", recipeTaskTitle: "Fix bug 7", racers: [{ agent: "other", model: "big" }] });
    const own = await planStart(req({ workspaceId: "w1", recipeId: "rc", input: "x", prompt: "mine", agent: "claude-code" }), member, deps({ recipes: [r] }));
    expect(own).toMatchObject({ prompt: "mine", racers: [{ agent: "claude-code" }] });
  });
  test("a recipe: needs its input, belongs to the workspace, and unattended modes are for admins", async () => {
    const asks = recipe({ prompt: "{{input}}" });
    await expect(planStart(req({ workspaceId: "w1", recipeId: "rc" }), member, deps({ recipes: [asks] }))).rejects.toThrow("needs an input");
    await expect(planStart(req({ workspaceId: "w1", recipeId: "rc" }), member, deps({ recipes: [recipe({ workspaceId: "w9" })] }))).rejects.toThrow("unknown recipe");
    const risky = recipe({ mode: "bypassPermissions" });
    await expect(planStart(req({ workspaceId: "w1", recipeId: "rc" }), member, deps({ recipes: [risky] }))).rejects.toThrow("only an admin");
    expect((await planStart(req({ workspaceId: "w1", recipeId: "rc" }), admin, deps({ recipes: [risky] }))).recipe?.mode).toBe("bypassPermissions");
  });
  test("a recipe on an existing task does not make a second task", async () => {
    const plan = await planStart(req({ taskId: "t1", recipeId: "rc" }), member, deps({ recipes: [recipe({ taskTitle: "More" })] }));
    expect(plan.recipeTaskTitle).toBeUndefined();
  });
  test("adopting is for admins, with one agent that can", async () => {
    await expect(planStart(req({ workspaceId: "w1", adopt: "abc" }), member, deps())).rejects.toThrow("only an admin can adopt");
    await expect(planStart(req({ workspaceId: "w1", adopt: "abc" }), admin, deps())).rejects.toThrow("cannot adopt");
    const d = deps({ provider: () => provider({ history: {} }) as never });
    expect((await planStart(req({ workspaceId: "w1", adopt: "abc" }), admin, d)).adopt).toBe("abc");
    expect(await planStart(req({ workspaceId: "w1", adopt: "abc", carry: true }), admin, d)).toMatchObject({ adopt: "abc", carry: true });
    await expect(planStart(req({ workspaceId: "w1", carry: true }), admin, d)).rejects.toThrow("only a session that is adopted");
    await expect(planStart(req({ workspaceId: "w1", adopt: "abc", racers: [{ agent: "x" }, { agent: "y" }], prompt: "p" }), admin, d)).rejects.toThrow("race cannot adopt");
  });
});

class Fake implements StartedSession {
  state = "idle";
  log: string[] = [];
  constructor(public id: string, private failOn: string[] = []) {}
  async setConfigOption(k: string, v: string) {
    this.log.push(`${k}=${v}`);
    if (this.failOn.includes(k)) throw new Error("refused");
  }
  note(_k: "error", d: { message: string }) {
    this.log.push(`note:${d.message}`);
  }
  async prompt(t: string, _a: undefined, by: string) {
    this.log.push(`prompt:${t}:${by}`);
  }
  closed = false;
  async close() {
    this.closed = true;
  }
}

describe("startSessions", () => {
  const plan = async (o: Partial<StartRequest> = {}, d = deps()) => planStart(req({ workspaceId: "w1", ...o }), member, d);

  test("starts and tracks one session per racer, all in one race", async () => {
    const created: unknown[] = [];
    const tracked: string[] = [];
    const out = await startSessions(await plan({ racers: [{ agent: "claude-code" }, { agent: "other" }], prompt: "go" }), {
      workspaceFor: () => "never", insertTask: () => {}, deleteTask: () => {}, forget: () => {},
      create: async (o) => (created.push(o), new Fake(`s${created.length}`)),
      track: (s) => tracked.push(s.id),
    });
    expect(out.started.map((s) => s.id)).toEqual(["s1", "s2"]);
    expect(tracked).toEqual(["s1", "s2"]);
    const raceIds = new Set(created.map((c) => (c as { raceId?: string }).raceId));
    expect(raceIds.size).toBe(1);
    expect([...raceIds][0]).toBeTruthy();
    expect(out.workspaceId).toBe("w1");
  });
  test("a single session has no race id", async () => {
    let seen: { raceId?: string } = { raceId: "x" };
    await startSessions(await plan(), { workspaceFor: () => "n", insertTask: () => {}, deleteTask: () => {}, forget: () => {}, create: async (o) => ((seen = o), new Fake("s")), track: () => {} });
    expect(seen.raceId).toBeUndefined();
  });
  test("a race is all or nothing: the first racer is closed and forgotten, the recipe's task removed", async () => {
    const first = new Fake("s1");
    const forgotten: string[] = [];
    const tasks: string[] = [];
    let n = 0;
    const p = await plan({ racers: [{ agent: "claude-code" }, { agent: "other" }], prompt: "go", recipeId: "rc" }, deps({ recipes: [recipe({ taskTitle: "Race" })] }));
    await expect(
      startSessions(p, {
        workspaceFor: () => "w1", insertTask: (t) => tasks.push(`+${t.id}`), deleteTask: (id) => tasks.push(`-${id}`),
        create: async () => {
          if (++n === 2) throw new Error("worktree failed");
          return first;
        },
        track: () => {}, forget: (s) => forgotten.push(s.id),
      }),
    ).rejects.toThrow("worktree failed");
    expect(first.closed).toBe(true);
    expect(forgotten).toEqual(["s1"]);
    expect(tasks).toHaveLength(2);
    expect(tasks[0]!.slice(1)).toBe(tasks[1]!.slice(1));
    expect(tasks.map((t) => t[0])).toEqual(["+", "-"]);
  });
  test("without a workspace one is found or made from the repositories", async () => {
    const d = deps({ provider: undefined });
    const p = await planStart(req({ repoIds: ["a"] }), member, d);
    let ws = "";
    await startSessions(p, { workspaceFor: (ids) => (ids.join(",") === "a" ? "made" : "?"), insertTask: () => {}, deleteTask: () => {}, forget: () => {}, create: async (o) => ((ws = o.workspaceId), new Fake("s")), track: () => {} });
    expect(ws).toBe("made");
  });
});

describe("kickOff", () => {
  const settle = () => new Promise((r) => setTimeout(r, 10));
  test("selects the model and mode, then sends the prompt as the person", async () => {
    const s = new Fake("s");
    const p = await planStart(req({ workspaceId: "w1", recipeId: "rc", prompt: "go" }), member, deps({ recipes: [recipe({ model: "big", mode: "plan" })] }));
    kickOff([s], p, "ana", () => {});
    await settle();
    expect(s.log).toEqual(["model=big", "mode=plan", "prompt:go:ana"]);
  });
  test("a refused model is noted in the log and the prompt still goes", async () => {
    const s = new Fake("s", ["model"]);
    const p = await planStart(req({ workspaceId: "w1", recipeId: "rc", prompt: "go" }), member, deps({ recipes: [recipe({ model: "big" })] }));
    kickOff([s], p, "ana", () => {});
    await settle();
    expect(s.log[1]).toContain('could not select the model "big": refused');
    expect(s.log.at(-1)).toBe("prompt:go:ana");
  });
  test("a session that did not come up idle gets nothing", async () => {
    const s = new Fake("s");
    s.state = "failed";
    kickOff([s], await planStart(req({ workspaceId: "w1", prompt: "go" }), member, deps()), "ana", () => {});
    await settle();
    expect(s.log).toEqual([]);
  });
  test("a prompt that cannot start is reported to the caller", async () => {
    const s = new Fake("s");
    s.prompt = async () => {
      throw new Error("budget");
    };
    const errs: unknown[] = [];
    kickOff([s], await planStart(req({ workspaceId: "w1", prompt: "go" }), member, deps()), "ana", (e) => errs.push(e));
    await settle();
    expect(errs).toHaveLength(1);
  });
});
