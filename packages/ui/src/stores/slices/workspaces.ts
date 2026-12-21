import type { ClientMessage, RepoInfo, WorkspaceInfo } from "@maalem/protocol";
import { computed, ref } from "vue";

/**
 * Workspaces (a named set of repositories; sessions and tasks are scoped to one) and the repository registry.
 * The workspace belongs to the window, as in VS Code: the address (`?w=`) wins, then this tab's own choice, then the last
 * one used anywhere (which only seeds a new window). Opening one touches the selection and the view, so the store does it.
 */
export function createWorkspaces(d: { send: (m: ClientMessage) => void; initial?: string | null }) {
  const { send } = d;
  const repos = ref<RepoInfo[]>([]);
  /** The daemon has told us its workspaces at least once (an empty list before that does not mean "none"). */
  const workspacesLoaded = ref(false);
  const workspaces = ref<WorkspaceInfo[]>([]);
  const workspaceId = ref<string | null>(d.initial ?? null);
  const workspace = computed(() => workspaces.value.find((w) => w.id === workspaceId.value) ?? workspaces.value[0]);
  const wsRepos = computed(() => (workspace.value?.repoIds ?? []).map((id) => repos.value.find((r) => r.id === id)).filter((r): r is RepoInfo => !!r));
  let wantedName: string | null = null;
  /** Asks for a workspace; `setWorkspaces` then reports it when it arrives so the page can open it. */
  function createWorkspace(name: string) {
    wantedName = name;
    send({ t: "workspace_create", name });
  }
  /** The server's list. Returns the workspace just created by this page, once, so that it can be opened. */
  function setWorkspaces(list: WorkspaceInfo[]): WorkspaceInfo | undefined {
    workspaces.value = list;
    workspacesLoaded.value = true;
    if (!wantedName) return undefined;
    const made = list.find((w) => w.name === wantedName);
    if (made) wantedName = null;
    return made;
  }
  const renameWorkspace = (id: string, name: string) => send({ t: "workspace_rename", id, name });
  const deleteWorkspace = (id: string) => send({ t: "workspace_delete", id });
  const addWorkspaceRepo = (id: string, o: { repoId?: string; path?: string }) => send({ t: "workspace_add_repo", id, ...o });
  const removeWorkspaceRepo = (id: string, repoId: string) => send({ t: "workspace_remove_repo", id, repoId });
  const listDirs = (path?: string) => send({ t: "dir_list", path });
  const addRepo = (path: string) => send({ t: "repo_add", path });
  const removeRepo = (id: string) => send({ t: "repo_remove", id });
  return { repos, workspaces, workspacesLoaded, workspaceId, workspace, wsRepos, createWorkspace, setWorkspaces, renameWorkspace, deleteWorkspace, addWorkspaceRepo, removeWorkspaceRepo, listDirs, addRepo, removeRepo };
}
