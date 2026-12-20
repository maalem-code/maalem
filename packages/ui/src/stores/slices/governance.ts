import { checksGate, foldChecks, type ApprovalRule, type CheckDef, type ClientMessage, type LinkEnd, type LinkKind, type Recipe, type SessionEvent, type SessionLink, type SessionSummary, type WorkspaceInfo } from "@maalem/protocol";
import { computed, ref, type ComputedRef, type Ref } from "vue";

/** What an admin sets per workspace to govern agents (approval rules, checks, recipes) and the links people draw between sessions. */
export function createGovernance(d: {
  send: (m: ClientMessage) => void;
  workspace: ComputedRef<WorkspaceInfo | undefined>;
  sessions: Ref<SessionSummary[]>;
  events: Record<string, SessionEvent[]>;
  selectedId: Ref<string | null>;
  setting: <T extends boolean | number | string>(key: string) => T | undefined;
}) {
  const { send, workspace, sessions, events, selectedId, setting } = d;
  const rules = ref<ApprovalRule[]>([]);
  const checks = ref<CheckDef[]>([]);
  const recipes = ref<Recipe[]>([]);
  const links = ref<SessionLink[]>([]);
  const wsRules = computed(() => rules.value.filter((r) => r.workspaceId === workspace.value?.id));
  const addRule = (r: Pick<ApprovalRule, "tool" | "scope" | "action" | "note">) => workspace.value && send({ t: "rule_add", workspaceId: workspace.value.id, ...r });
  const deleteRule = (id: string) => send({ t: "rule_delete", id });
  // Checks: commands the workspace runs in a session's worktree; results are events folded per session.
  const wsRecipes = computed(() => recipes.value.filter((r) => r.workspaceId === workspace.value?.id));
  const addRecipe = (r: Omit<Extract<ClientMessage, { t: "recipe_add" }>, "t" | "workspaceId">) => workspace.value && send({ t: "recipe_add", workspaceId: workspace.value.id, ...r });
  const deleteRecipe = (id: string) => send({ t: "recipe_delete", id });
  const wsChecks = computed(() => checks.value.filter((c) => c.workspaceId === workspace.value?.id));
  const checkResults = computed(() => foldChecks(events[selectedId.value ?? ""] ?? []));
  const requireChecks = computed(() => setting<boolean>("checks.requireForMerge") === true);
  /** Would the merge of this session's mount be allowed by the checks (only meaningful when `requireChecks`)? */
  const gateFor = (sessionId: string, mount: string) => checksGate(checks.value.filter((c) => c.workspaceId === sessions.value.find((s) => s.id === sessionId)?.workspaceId), foldChecks(events[sessionId] ?? []), mount);
  const runChecks = (checkId?: string) => selectedId.value && send({ t: "check_run", session: selectedId.value, ...(checkId ? { checkId } : {}) });
  const addCheck = (name: string, command: string) => workspace.value && send({ t: "check_add", workspaceId: workspace.value.id, name, command });
  const deleteCheck = (id: string) => send({ t: "check_delete", id });
  const wsLinks = computed(() => links.value.filter((l) => l.workspaceId === workspace.value?.id));
  const linksOf = (sessionId: string) => wsLinks.value.filter((l) => (l.from.kind === "maalem" && l.from.id === sessionId) || (l.to.kind === "maalem" && l.to.id === sessionId));
  const addLink = (from: LinkEnd, to: LinkEnd, kind: LinkKind, note?: string) => workspace.value && send({ t: "link_add", workspaceId: workspace.value.id, from, to, kind, ...(note?.trim() ? { note: note.trim() } : {}) });
  const deleteLink = (id: string) => send({ t: "link_delete", id });
  const linkContext = (id: string, session: string) => send({ t: "link_context", id, session });
  return { rules, checks, recipes, links, wsRules, addRule, deleteRule, wsRecipes, addRecipe, deleteRecipe, wsChecks, checkResults, requireChecks, gateFor, runChecks, addCheck, deleteCheck, wsLinks, linksOf, addLink, deleteLink, linkContext };
}
