import { randomUUID } from "node:crypto";
import { applyRecipe, canUseMode, forbidden, invalid, notFound, recipeAsksInput, type ClientMessage, type Recipe, type RepoInfo, type TaskInfo, type UserInfo, type WorkspaceInfo } from "@maalem/protocol";
import type { AgentProvider } from "@maalem/ext-api";
import { can } from "./auth.js";
import { DEFAULT_AGENT } from "./builtin.js";

export type StartRequest = Extract<ClientMessage, { t: "create" }>;

export interface Racer {
  agent: string;
  model?: string | undefined;
}

/** A validated request to start one session, or a race of several: everything the daemon decided, nothing started yet. */
export interface StartPlan {
  repos: RepoInfo[];
  workspace?: WorkspaceInfo | undefined;
  task?: TaskInfo | undefined;
  recipe?: Recipe | undefined;
  /** Title of a task the recipe asks to create. */
  recipeTaskTitle?: string | undefined;
  prompt?: string | undefined;
  racers: Racer[];
  isRace: boolean;
  /** The outside session to go on with; `carry`: with the uncommitted work of the checkout it used. */
  adopt?: string | undefined;
  carry?: boolean | undefined;
}

export interface PlanDeps {
  tasks(): TaskInfo[];
  repos(): RepoInfo[];
  recipes(): Recipe[];
  workspaceById(id: string): WorkspaceInfo;
  registerRepo(path: string): Promise<RepoInfo>;
  defaultRepo: string;
  provider(id: string): AgentProvider | undefined;
}

/** All the rules about what may be started, in one place. Throws a readable error when the request is not allowed. */
export async function planStart(m: StartRequest, me: UserInfo, d: PlanDeps): Promise<StartPlan> {
  const task = m.taskId ? d.tasks().find((t) => t.id === m.taskId) : undefined;
  if (m.taskId && !task) throw notFound(`unknown task ${m.taskId}`);
  const all = d.repos();
  const wsp = m.workspaceId ?? task?.workspaceId;
  const workspace = wsp ? d.workspaceById(wsp) : undefined;
  if (task?.workspaceId && workspace && task.workspaceId !== workspace.id) throw new Error("the task belongs to another workspace");
  const byId = (id: string) => all.find((r) => r.id === id) ?? (() => { throw notFound(`unknown repository ${id}`); })();
  let repos: RepoInfo[];
  if (m.repoIds?.length) {
    repos = m.repoIds.map(byId);
  } else if (m.repo) {
    repos = [await d.registerRepo(m.repo)];
  } else if (task?.repoIds.length) {
    repos = task.repoIds.map((id) => all.find((r) => r.id === id)).filter((r): r is RepoInfo => !!r);
  } else if (workspace?.repoIds.length) {
    repos = workspace.repoIds.map(byId);
  } else if (d.defaultRepo) {
    repos = [await d.registerRepo(d.defaultRepo)];
  } else {
    throw new Error(workspace ? "this workspace has no repository yet: add one first" : "choose a workspace and at least one repository");
  }
  if (new Set(repos.map((r) => r.id)).size !== repos.length) throw new Error("a repository can only be mounted once per session");
  if (workspace && repos.some((r) => !workspace.repoIds.includes(r.id))) throw new Error("a repository of the session is not in the workspace");
  // a recipe of this workspace supplies what the request leaves out (agent, model, mode, prompt, task)
  const recipe = m.recipeId ? d.recipes().find((r) => r.id === m.recipeId) : undefined;
  if (m.recipeId && (!recipe || recipe.workspaceId !== workspace?.id)) throw notFound("unknown recipe for this workspace");
  if (recipe && recipeAsksInput(recipe) && !m.input?.trim()) throw new Error(`the recipe "${recipe.name}" needs an input (what to do)`);
  if (recipe?.mode && !canUseMode(recipe.mode, can.manageRepos(me))) throw forbidden("only an admin can start a recipe whose agent acts without asking");
  const applied = recipe ? applyRecipe(recipe, m.input) : {};
  const prompt = m.prompt?.trim() ? m.prompt : applied.prompt;
  if (m.racers && !prompt?.trim()) throw new Error("a race needs a prompt: every racer gets the same one");
  const racers: Racer[] = m.racers ? m.racers.map((r) => ({ ...r })) : [{ agent: m.agent ?? recipe?.agent ?? DEFAULT_AGENT, model: recipe?.model as string | undefined }];
  if (m.racers && recipe?.model) for (const r of racers) r.model ??= recipe.model;
  for (const r of racers) {
    const provider = d.provider(r.agent);
    if (!provider) throw new Error(`unknown agent "${r.agent}" (is its extension enabled?)`);
    const av = await provider.availability?.();
    if (av && !av.ok) throw new Error(`${provider.label} is not available: ${av.reason}`);
  }
  if (m.carry && !m.adopt) throw invalid("only a session that is adopted can bring its uncommitted work along");
  if (m.adopt) {
    if (!can.manageRepos(me)) throw forbidden("only an admin can adopt a session kept outside Maalem (it carries the context of another project)");
    if (m.racers) throw new Error("a race cannot adopt a session");
    if (!d.provider(racers[0]!.agent)?.history) throw new Error(`the agent "${racers[0]!.agent}" cannot adopt sessions`);
  }
  return { repos, workspace, task, recipe, recipeTaskTitle: task ? undefined : applied.taskTitle, prompt, racers, isRace: Boolean(m.racers), adopt: m.adopt, carry: m.carry };
}

/** What a started session must offer for the follow-up (model, mode, first prompt). */
export interface StartedSession {
  id: string;
  state: string;
  setConfigOption(configId: string, value: string): Promise<void>;
  note(kind: "error", data: { message: string }): void;
  prompt(text: string, onAccepted: undefined, by: string): Promise<void>;
  close(removeTree: boolean): Promise<void>;
}

export interface StartDeps<S extends StartedSession> {
  workspaceFor(repoIds: string[]): string;
  insertTask(t: { id: string; title: string; workspaceId: string; repoIds: string[] }): void;
  deleteTask(id: string): void;
  create(o: { repos: RepoInfo[]; taskId?: string | undefined; workspaceId: string; agent: string; raceId?: string | undefined; adopt?: string | undefined; carry?: boolean | undefined }): Promise<S>;
  /** Registers a session with the daemon (listeners, list) as soon as it exists. */
  track(s: S): void;
  /** Forgets a session that was started and then discarded. */
  forget(s: S): void;
}

/** Starts the planned sessions. A race is all or nothing: if one racer fails, the ones already started (and the task made for them) are removed. */
export async function startSessions<S extends StartedSession>(plan: StartPlan, d: StartDeps<S>): Promise<{ started: S[]; workspaceId: string; taskId?: string; madeTask?: string }> {
  const raceId = plan.isRace ? randomUUID().slice(0, 8) : undefined;
  const workspaceId = plan.workspace?.id ?? d.workspaceFor(plan.repos.map((r) => r.id));
  const started: S[] = [];
  let madeTask: string | undefined;
  if (plan.recipeTaskTitle) {
    madeTask = randomUUID().slice(0, 8);
    d.insertTask({ id: madeTask, title: plan.recipeTaskTitle, workspaceId, repoIds: plan.repos.map((r) => r.id) });
  }
  const taskId = plan.task?.id ?? madeTask;
  try {
    for (const r of plan.racers) {
      const s = await d.create({ repos: plan.repos, taskId, workspaceId, agent: r.agent, raceId, adopt: plan.adopt, carry: plan.carry });
      started.push(s);
      d.track(s);
    }
  } catch (err) {
    for (const s of started) {
      await s.close(true).catch(() => {});
      d.forget(s);
    }
    if (madeTask) d.deleteTask(madeTask);
    throw err;
  }
  return { started, workspaceId, ...(taskId ? { taskId } : {}), ...(madeTask ? { madeTask } : {}) };
}

/** The recipe's model and mode, then the first prompt, on every session that came up idle. Errors of the first two are noted in the log, the prompt's are returned. */
export function kickOff<S extends StartedSession>(started: S[], plan: StartPlan, by: string, fail: (e: unknown) => void): void {
  const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
  started.forEach((sess, i) => {
    if (sess.state !== "idle") return;
    const model = plan.racers[i]?.model;
    const mode = plan.recipe?.mode;
    const go = async () => {
      if (model) await sess.setConfigOption("model", model).catch((e) => sess.note("error", { message: `could not select the model "${model}": ${msg(e)}` }));
      if (mode) await sess.setConfigOption("mode", mode).catch((e) => sess.note("error", { message: `could not select the mode "${mode}": ${msg(e)}` }));
      if (plan.prompt) await sess.prompt(plan.prompt, undefined, by);
    };
    go().catch(fail);
  });
}
