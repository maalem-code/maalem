import type { ApiResult, ApiSpec, ClientMessage, ServerMessage } from "@maalem/protocol";
import { ref, type Ref } from "vue";
import type { createRpc } from "@/lib/rpc";

export type FileContent = { content: string; truncated: boolean; binary: boolean; mime?: string };

/** What a session produced (previews, containers, API specs) and read-only browsing of files (repositories and session worktrees). */
export function createBrowse(d: { send: (m: ClientMessage) => void; selectedId: Ref<string | null>; rpc: ReturnType<typeof createRpc> }) {
  const { send, selectedId, rpc } = d;
  const previews = ref<Record<string, Extract<ServerMessage, { t: "preview" }>>>({});
  const containerLogs = ref<Record<string, string>>({});
  const apiSpecs = ref<Record<string, { source: string; spec: ApiSpec }>>({});
  // browsing a registered repository (no session needed)
  const dirListing = ref<Extract<ServerMessage, { t: "dir_list" }> | null>(null);
  const repoFiles = ref<Record<string, { files: string[]; changed: Record<string, "A" | "M"> }>>({});
  const repoContent = ref<Record<string, FileContent>>({});
  const changedFiles = ref<Record<string, Record<string, "A" | "M">>>({});
  const openPath = ref<Record<string, string | null>>({});
  const fileContent = ref<Record<string, FileContent>>({});
  const toolImages = ref<Record<string, { mime: string; data: string }[]>>({});
  const loadToolImages = (sid: string, toolCallId: string) => send({ t: "tool_images", session: sid, toolCallId });
  const fileKey = (sid: string, p: string) => `${sid}\0${p}`;
  const refreshRepo = (id: string) => send({ t: "repo_files", repo: id });
  // file contents are read on demand by the editor tabs that show them
  const loadRepoFile = (id: string, path: string) => send({ t: "repo_file", repo: id, path });
  const repoFile = (id: string, path: string) => repoContent.value[`${id}\0${path}`] ?? null;
  const loadSessionFile = (sid: string, path: string) => send({ t: "file", session: sid, path });
  const sessionFile = (sid: string, path: string) => fileContent.value[fileKey(sid, path)] ?? null;
  const scanPreview = () => selectedId.value && send({ t: "preview_scan", session: selectedId.value });
  const dockerLogs = (container: string) => selectedId.value && send({ t: "docker_logs", session: selectedId.value, container });
  const dockerAction = (container: string, action: "start" | "stop" | "restart") => selectedId.value && send({ t: "docker_action", session: selectedId.value, container, action });
  const loadApi = (source: string) => selectedId.value && send({ t: "api_load", session: selectedId.value, source });
  /** Send one HTTP request through the daemon; resolves with its answer. */
  function apiRequest(call: { method: string; url: string; headers: { name: string; value: string }[]; body?: string }): Promise<{ result?: ApiResult; error?: string }> {
    const session = selectedId.value;
    if (!session) return Promise.resolve({ error: "no session" });
    const id = rpc.id("q");
    return rpc.expect<{ result?: ApiResult; error?: string }>(id, 30_000, { error: "no answer from the daemon" }, () => send({ t: "api_request", session, id, ...call }));
  }
  return { toolImages, loadToolImages, previews, containerLogs, apiSpecs, dirListing, repoFiles, repoContent, changedFiles, openPath, fileContent, fileKey, refreshRepo, loadRepoFile, repoFile, loadSessionFile, sessionFile, scanPreview, dockerLogs, dockerAction, loadApi, apiRequest };
}
