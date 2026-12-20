/**
 * A recipe: a named starting point for a session, shared by a whole workspace. An admin writes it once
 * (agent, model, mode, first prompt, optionally a task to open); anyone starts a configured session from it in one click.
 * `{{input}}` in the prompt or the task title is replaced by what the person types when they use it.
 */
export interface Recipe {
  id: string;
  workspaceId: string;
  name: string;
  description?: string;
  agent?: string;
  model?: string;
  /** A permission mode of the agent (e.g. "plan"). `bypassPermissions` and `auto` are only honoured for admins. */
  mode?: string;
  prompt?: string;
  /** When set, using the recipe also opens a task with this title and attaches the session to it. */
  taskTitle?: string;
  createdBy?: string;
  createdAt: number;
}

export const INPUT_PLACEHOLDER = "{{input}}";
/** Modes that make the agent act without asking: admins only, whoever wrote the recipe. */
export const UNATTENDED_MODES = ["bypassPermissions", "auto"];
/** Is this permission mode one where the agent acts without asking? */
export const isUnattendedMode = (mode: unknown): boolean => typeof mode === "string" && UNATTENDED_MODES.includes(mode);
/** May this person use the mode? Unattended modes are for admins (the daemon decides; the UI only hides what would be refused). */
export const canUseMode = (mode: unknown, isAdmin: boolean): boolean => isAdmin || !isUnattendedMode(mode);

/** Does using this recipe need the person to type something? */
export const recipeAsksInput = (r: Pick<Recipe, "prompt" | "taskTitle">) => (r.prompt ?? "").includes(INPUT_PLACEHOLDER) || (r.taskTitle ?? "").includes(INPUT_PLACEHOLDER);

const fill = (text: string, input: string) => text.split(INPUT_PLACEHOLDER).join(input.trim());

/**
 * What a recipe starts: the first prompt and the task title, with the person's input put in place.
 * Input given to a recipe that has no placeholder is appended to the prompt rather than lost.
 */
export function applyRecipe(r: Pick<Recipe, "prompt" | "taskTitle">, input = ""): { prompt?: string; taskTitle?: string } {
  const extra = input.trim();
  const holds = recipeAsksInput(r);
  let prompt = r.prompt ? fill(r.prompt, extra) : undefined;
  if (!holds && extra) prompt = prompt ? `${prompt}\n\n${extra}` : extra;
  const taskTitle = r.taskTitle ? fill(r.taskTitle, extra).trim().slice(0, 200) : undefined;
  return { ...(prompt ? { prompt } : {}), ...(taskTitle ? { taskTitle } : {}) };
}
