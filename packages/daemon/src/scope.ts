import type { ServerMessage } from "@maalem/protocol";

/** What the filter needs to know about the data; the app provides it from the store. */
export interface ScopeLookup {
  /** Workspace of a session (undefined: a session from before workspaces existed, visible everywhere). */
  sessionWorkspace(sessionId: string): string | undefined;
  taskWorkspace(taskId: string): string | undefined;
}

/**
 * What one page may receive. `scope` is the workspace the page opened (a page that has not said yet, or a script, sees everything).
 * Session and task data of other workspaces is dropped or trimmed; global data (repositories, workspaces, users, settings, quota) is untouched.
 * Returns null when the page must not get the message at all.
 */
export function scopeMessage(msg: ServerMessage, scope: string | undefined, look: ScopeLookup): ServerMessage | null {
  if (scope === undefined) return msg;
  const visible = (w: string | undefined) => w === undefined || w === scope;
  switch (msg.t) {
    case "event":
    case "events":
    case "log_earlier":
    case "diff":
    case "review_diff":
    case "comments":
    case "preview":
    case "preview_state":
    case "container_logs":
    case "api_spec":
    case "api_response":
    case "web_response":
    case "web_ws":
    case "files":
    case "file":
    case "tool_images":
      return visible(look.sessionWorkspace(msg.session)) ? msg : null;
    case "delivery":
    case "contract":
      return visible(look.taskWorkspace(msg.taskId)) ? msg : null;
    case "sessions":
      return { ...msg, list: msg.list.filter((s) => visible(s.workspaceId)) };
    case "tasks":
      return { ...msg, list: msg.list.filter((t) => visible(t.workspaceId)) };
    case "checks":
      return { ...msg, list: msg.list.filter((c) => visible(c.workspaceId)) };
    case "recipes":
      return { ...msg, list: msg.list.filter((r) => visible(r.workspaceId)) };
    case "links":
      return { ...msg, list: msg.list.filter((l) => visible(l.workspaceId)) };
    case "rules":
      return { ...msg, list: msg.list.filter((r) => visible(r.workspaceId)) };
    case "handoffs":
      return { ...msg, list: msg.list.filter((h) => visible(h.workspaceId ?? (h.taskId ? look.taskWorkspace(h.taskId) : undefined))) };
    // Global by design: not tied to a workspace. A new server message must be listed here or above, or the build fails.
    case "repos":
    case "workspaces":
    case "quota":
    case "history":
    case "history_open":
    case "history_done":
    case "kept": // covers every workspace: the app sends it to admins only
    case "folder_changes":
    case "folder_diff":
    case "ext":
    case "extensions":
    case "settings":
    case "me":
    case "users":
    case "user_token":
    case "relay_status":
    case "agent_check_result":
    case "clone_result":
    case "created":
    case "search_result":
    case "dir_list":
    case "repo_files":
    case "repo_file":
    case "pong":
    case "ui_file":
    case "incompatible":
    case "error":
      return msg;
    default:
      return assertNever(msg);
  }
}

/** Compile-time proof that every server message was classified; at run time an unknown one is dropped, never leaked. */
function assertNever(msg: never): null {
  console.error(`scope: unclassified server message "${(msg as { t?: string }).t}" dropped`);
  return null;
}
