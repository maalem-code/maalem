import { checksGate, foldChecks, foldPromptQueue, isServerMessage, PROTOCOL_VERSION, resolveSetting, type SettingDef, type SettingScope, type SettingValue, type SettingValues } from "@maalem/protocol";
import type { ExternalSession, LinkEnd, LinkKind, SessionLink, AgentCheckStep, SearchHit, AgentSummary, ApprovalRule, CheckDef, Recipe, ExtensionSummary, ApiResult, ApiSpec, ClientMessage, ContractVersion, DeliveryItem, UserInfo, HandoffInfo, RepoInfo, ReviewComment, ServerMessage, SessionEvent, QuotaPoolInfo, SessionSummary, TaskInfo, WorkspaceInfo } from "@maalem/protocol";
import { mobileDetail } from "@/lib/mobile";
import { defineStore } from "pinia";
import { computed, ref, watch } from "vue";
import { toast } from "vue-sonner";
import { t } from "@/i18n";
import { ATTENTION_LABEL, attentionItems } from "@/lib/attention";
import { buildTranscript } from "@/lib/transcript";
import { sessionMeta } from "@/lib/sessionmeta";
import * as extensionHost from "@/extensions/host";

export const useMaalem = defineStore("maalem", () => {
  const connected = ref(false);
  const sessions = ref<SessionSummary[]>([]);
  const selectedId = ref<string | null>(null);
  const events = ref<Record<string, SessionEvent[]>>({});
  const diffs = ref<Record<string, { mount: string; diff: string; status: string }[]>>({});
  const repos = ref<RepoInfo[]>([]);
  const handoffs = ref<HandoffInfo[]>([]);
  const rules = ref<ApprovalRule[]>([]);
  const checks = ref<CheckDef[]>([]);
  const recipes = ref<Recipe[]>([]);
  const links = ref<SessionLink[]>([]);
  /** The daemon has told us its workspaces at least once (an empty list before that does not mean "none"). */
  const workspacesLoaded = ref(false);
  /** Sessions an agent kept on the daemon's machine, by agent id (admin only). */
  const externalSessions = ref<Record<string, { sessions: ExternalSession[]; error?: string; loading: boolean }>>({});
  const delivery = ref<Record<string, DeliveryItem[]>>({});
  const contracts = ref<Record<string, ContractVersion[]>>({});
  const tasks = ref<TaskInfo[]>([]);
  // workspaces: a named set of repositories; the sidebar, tasks and new sessions are scoped to the current one
  const workspaces = ref<WorkspaceInfo[]>([]);
  // The workspace belongs to the window, as in VS Code: the address (?w=) wins, then this tab's own choice,
  // then the last one used anywhere (which only seeds a new window).
  const workspaceId = ref<string | null>(new URLSearchParams(location.search).get("w") ?? sessionStorage.getItem("maalem.workspace") ?? localStorage.getItem("maalem.workspace"));
  const workspace = computed(() => workspaces.value.find((w) => w.id === workspaceId.value) ?? workspaces.value[0]);
  const wsRepos = computed(() => (workspace.value?.repoIds ?? []).map((id) => repos.value.find((r) => r.id === id)).filter((r): r is RepoInfo => !!r));
  const wsSessions = computed(() => sessions.value.filter((s) => s.workspaceId === workspace.value?.id));
  const wsTasks = computed(() => tasks.value.filter((t) => t.workspaceId === workspace.value?.id));
  let wantedName: string | null = null;
  watch(workspace, (w) => (document.title = w ? `${w.name} — Maalem` : "Maalem"), { immediate: true });

  // keep a selected session that belongs to the current workspace
  watch([workspace, sessions], () => {
    const mine = wsSessions.value;
    if (!selectedId.value || !mine.some((s) => s.id === selectedId.value)) selectedId.value = mine[0]?.id ?? null;
  });
  /** What the main panel shows: the selected session, a task page, or the repository list. */
  const view = ref<{ kind: "session" } | { kind: "task"; id: string } | { kind: "workspace" } | { kind: "team" } | { kind: "settings" } | { kind: "race"; id: string } | { kind: "usage" } | { kind: "help" } | { kind: "history" } | { kind: "ext"; key: string } | { kind: "audit"; scope: { session: string } | { task: string } }>({ kind: "session" });
  // accounts
  const auth = ref<"checking" | "anonymous" | "ready">("checking");
  const loginError = ref("");
  const me = ref<UserInfo>();
  const users = ref<UserInfo[]>([]);
  /** A token just issued by the server (shown once to the admin who asked, or to oneself after a rotation). */
  const issued = ref<{ userId: string; name: string; token: string }>();
  const defaultRepo = ref("");
  // Read-only code browsing (per session): file list, which file is open, and its last known content.
  const files = ref<Record<string, string[]>>({});
  // preview: what the session produced
  // settings: the registry and what is set at each scope (see @maalem/protocol settings.ts)
  const settingSchema = ref<SettingDef[]>([]);
  const settingsApp = ref<SettingValues>({});
  const settingsUser = ref<SettingValues>({});
  const settingsWs = ref<Record<string, SettingValues>>({});
  /** The value in force for the current user and workspace; undefined for an unknown key. */
  function setting<T extends SettingValue>(key: string): T | undefined {
    const def = settingSchema.value.find((d) => d.key === key);
    if (!def) return undefined;
    return resolveSetting(def, { application: settingsApp.value, user: settingsUser.value, workspace: workspace.value ? settingsWs.value[workspace.value.id] : undefined }).value as T;
  }
  /** `value: null` resets. */
  const setSetting = (scope: SettingScope, key: string, value: SettingValue | null) =>
    send({ t: "setting_set", scope, key, value, ...(scope === "workspace" && workspace.value ? { workspaceId: workspace.value.id } : {}) });

  // extensions loaded by the daemon, and the agents they provide
  const extensions = ref<ExtensionSummary[]>([]);
  const agents = ref<AgentSummary[]>([]);
  extensionHost.connect({ send: (ext, type, data) => send({ t: "ext", ext, type, data }), selectedSessionId: () => selectedId.value, setting: (key) => setting(key), workspaceRepos: () => wsRepos.value.map((r) => ({ id: r.id, name: r.name })), showView: (key) => { view.value = { kind: "ext", key }; } });
  const previews = ref<Record<string, Extract<ServerMessage, { t: "preview" }>>>({});
  const containerLogs = ref<Record<string, string>>({});
  const apiSpecs = ref<Record<string, { source: string; spec: ApiSpec }>>({});
  const apiResponses = ref<Record<string, { result?: ApiResult; error?: string }>>({});
  // browsing a registered repository (no session needed)
  const dirListing = ref<Extract<ServerMessage, { t: "dir_list" }> | null>(null);
  const repoFiles = ref<Record<string, { files: string[]; changed: Record<string, "A" | "M"> }>>({});
  const repoContent = ref<Record<string, { content: string; truncated: boolean; binary: boolean }>>({});
  const changedFiles = ref<Record<string, Record<string, "A" | "M">>>({});
  const openPath = ref<Record<string, string | null>>({});
  const fileContent = ref<Record<string, { content: string; truncated: boolean; binary: boolean }>>({});
  const fileKey = (sid: string, p: string) => `${sid}\0${p}`;

  // Review comments live in the daemon (SQLite): shared by every client and kept across restarts.
  const comments = ref<Record<string, ReviewComment[]>>({});

  const cursors: Record<string, number> = {}; // last seq seen per session, for replay after reconnect
  let ws: WebSocket | undefined;

  const selected = computed(() => sessions.value.find((s) => s.id === selectedId.value) ?? null);
  const meta = computed(() => sessionMeta(events.value[selectedId.value ?? ""] ?? []));
  /** The account's usage limits, as last read from (or pushed by) the agent. */
  const quota = ref<QuotaPoolInfo[] | null>(null);
  const fetchQuota = () => selectedId.value && send({ t: "quota_status", session: selectedId.value });
  const setConfig = (configId: string, value: string | boolean) => selectedId.value && send({ t: "session_config", session: selectedId.value, configId, value });
  const transcript = computed(() => buildTranscript(events.value[selectedId.value ?? ""] ?? []));
  // Attention inbox: a view of session state (lib/attention.ts). What the human has looked at is remembered per browser.
  const lastTurnEnd = ref<Record<string, number>>({});
  const loadJson = <T>(key: string, fallback: T): T => {
    try {
      return JSON.parse(localStorage.getItem(key) ?? "") as T;
    } catch {
      return fallback;
    }
  };
  const seenAt = ref<Record<string, number>>(loadJson("maalem.seenAt", {}));
  const lastVisit = ref<number>(loadJson("maalem.lastVisit", Date.now()));
  const touchVisit = () => {
    lastVisit.value = Date.now();
    localStorage.setItem("maalem.lastVisit", String(lastVisit.value));
  };
  function markSeen(id: string) {
    seenAt.value[id] = Date.now();
    localStorage.setItem("maalem.seenAt", JSON.stringify(seenAt.value));
  }
  addEventListener("blur", touchVisit);
  addEventListener("pagehide", touchVisit);
  setInterval(() => document.hasFocus() && touchVisit(), 30_000);
  const attention = computed(() => attentionItems({ sessions: wsSessions.value, handoffs: handoffs.value.filter((h) => !h.taskId || tasks.value.some((t) => t.id === h.taskId)), lastTurnEnd: lastTurnEnd.value, seenAt: seenAt.value, lastVisit: lastVisit.value }));
  // looking at the session that just finished is looking at it
  watch([() => lastTurnEnd.value[selectedId.value ?? ""], view], () => {
    if (selectedId.value && view.value.kind === "session" && document.hasFocus()) markSeen(selectedId.value);
  });
  watch(attention, (items) => {
    document.title = `${items.length ? `(${items.length}) ` : ""}${workspace.value ? `${workspace.value.name} — Maalem` : "Maalem"}`;
  });
  // Desktop notification for what newly needs the human, when asked for (user setting) and not already looking at it.
  const notified = new Set<string>();
  let notifyAfter = Date.now() + 4000; // events replayed at connection are not news
  watch(connected, () => (notifyAfter = Date.now() + 4000));
  watch(attention, (items) => {
    const live = new Set(items.map((i) => `${i.sessionId}:${i.kind}:${i.since}`));
    for (const k of [...notified]) if (!live.has(k)) notified.delete(k);
    for (const i of items) {
      const key = `${i.sessionId}:${i.kind}:${i.since}`;
      if (notified.has(key)) continue;
      notified.add(key);
      if (Date.now() < notifyAfter || !setting<boolean>("ui.notifications") || typeof Notification === "undefined") continue;
      if (document.hasFocus() && i.sessionId === selectedId.value) continue;
      if (Notification.permission === "default") void Notification.requestPermission();
      if (Notification.permission === "granted") new Notification(`Maalem — ${i.title}`, { body: ATTENTION_LABEL[i.kind] });
    }
  });
  /** Prompts of the selected session waiting for the agent (see `foldPromptQueue`). */
  const queue = computed(() => foldPromptQueue(events.value[selectedId.value ?? ""] ?? []));
  const cancelQueued = (id: string) => selectedId.value && send({ t: "prompt_cancel", session: selectedId.value, id });
  const moveQueued = (id: string, to: number) => selectedId.value && send({ t: "prompt_move", session: selectedId.value, id, to });
  const wsRules = computed(() => rules.value.filter((r) => r.workspaceId === workspace.value?.id));
  const addRule = (r: Pick<ApprovalRule, "tool" | "scope" | "action" | "note">) => workspace.value && send({ t: "rule_add", workspaceId: workspace.value.id, ...r });
  const deleteRule = (id: string) => send({ t: "rule_delete", id });
  // Checks: commands the workspace runs in a session's worktree; results are events folded per session.
  const showUsage = () => { view.value = { kind: "usage" }; };
  const wsRecipes = computed(() => recipes.value.filter((r) => r.workspaceId === workspace.value?.id));
  const addRecipe = (r: Omit<Extract<ClientMessage, { t: "recipe_add" }>, "t" | "workspaceId">) => workspace.value && send({ t: "recipe_add", workspaceId: workspace.value.id, ...r });
  const deleteRecipe = (id: string) => send({ t: "recipe_delete", id });
  const wsChecks = computed(() => checks.value.filter((c) => c.workspaceId === workspace.value?.id));
  const checkResults = computed(() => foldChecks(events.value[selectedId.value ?? ""] ?? []));
  const requireChecks = computed(() => setting<boolean>("checks.requireForMerge") === true);
  /** Would the merge of this session's mount be allowed by the checks (only meaningful when `requireChecks`)? */
  const gateFor = (sessionId: string, mount: string) => checksGate(checks.value.filter((c) => c.workspaceId === sessions.value.find((s) => s.id === sessionId)?.workspaceId), foldChecks(events.value[sessionId] ?? []), mount);
  const runChecks = (checkId?: string) => selectedId.value && send({ t: "check_run", session: selectedId.value, ...(checkId ? { checkId } : {}) });
  const addCheck = (name: string, command: string) => workspace.value && send({ t: "check_add", workspaceId: workspace.value.id, name, command });
  const deleteCheck = (id: string) => send({ t: "check_delete", id });
  const pendingTotal = computed(() => wsSessions.value.reduce((n, s) => n + s.pendingApprovals, 0));

  function send(msg: ClientMessage) {
    if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  }

  /** Set when the daemon speaks another protocol version than this page: the page cannot work until it is reloaded. */
  const incompatible = ref<{ server: number; client: number } | undefined>();
  function onMessage(msg: ServerMessage) {
    switch (msg.t) {
      case "incompatible": {
        incompatible.value = { server: msg.server, client: msg.client };
        // a newer page build is probably on the server: fetch it, once a minute at most (a loop would hammer a daemon that is simply older)
        const last = Number(sessionStorage.getItem("maalem.incompatibleReload") ?? 0);
        const typing = [...document.querySelectorAll("textarea, input")].some((e) => (e as HTMLInputElement).value?.trim() && (e as HTMLInputElement).type !== "hidden");
        if (!typing && Date.now() - last > 60_000) {
          sessionStorage.setItem("maalem.incompatibleReload", String(Date.now()));
          location.reload();
        }
        break;
      }
      case "sessions":
        sessions.value = msg.list;
        break;
      case "event": {
        const list = (events.value[msg.session] ??= []);
        if (msg.ev.seq > (cursors[msg.session] ?? 0)) {
          list.push(msg.ev);
          cursors[msg.session] = msg.ev.seq;
          if (msg.ev.kind === "turn_end") lastTurnEnd.value[msg.session] = msg.ev.ts;
        }
        break;
      }
      case "events": {
        // a whole replay at once: one reactive update instead of one per event
        const fresh = msg.list.filter((e) => e.seq > (cursors[msg.session] ?? 0));
        if (!fresh.length) break;
        const list = (events.value[msg.session] ??= []);
        list.push(...fresh);
        cursors[msg.session] = fresh[fresh.length - 1]!.seq;
        const end = [...fresh].reverse().find((e) => e.kind === "turn_end");
        if (end) lastTurnEnd.value[msg.session] = end.ts;
        break;
      }
      case "diff": {
        diffs.value[msg.session] = msg.parts;
        // The agent just changed files: keep an open Code view current.
        const open = openPath.value[msg.session];
        if (open) {
          send({ t: "file", session: msg.session, path: open });
          send({ t: "files", session: msg.session });
        }
        break;
      }
      case "files":
        files.value[msg.session] = msg.files;
        changedFiles.value[msg.session] = msg.changed ?? {};
        break;
      case "file":
        fileContent.value[fileKey(msg.session, msg.path)] = { content: msg.content, truncated: msg.truncated, binary: msg.binary };
        break;
      case "dir_list":
        dirListing.value = msg;
        break;
      case "agent_check_result": {
        const done = agentChecks.get(msg.id);
        agentChecks.delete(msg.id);
        done?.({ ok: msg.ok, steps: msg.steps, reply: msg.reply });
        break;
      }
      case "clone_result": {
        const done = clones.get(msg.url);
        clones.delete(msg.url);
        done?.({ repoId: msg.repoId, error: msg.error });
        break;
      }
      case "search_result": {
        const done = searches.get(msg.id);
        searches.delete(msg.id);
        done?.({ hits: msg.hits, truncated: msg.truncated, error: msg.error });
        break;
      }
      case "repo_files":
        repoFiles.value[msg.repo] = { files: msg.files, changed: msg.changed };
        break;
      case "repo_file":
        repoContent.value[`${msg.repo}\0${msg.path}`] = { content: msg.content, truncated: msg.truncated, binary: msg.binary };
        break;
      case "ext":
        extensionHost.dispatch(msg.ext, msg.type, msg.data);
        break;
      case "settings":
        settingSchema.value = msg.schema;
        settingsApp.value = msg.application;
        settingsUser.value = msg.user;
        settingsWs.value = msg.workspaces;
        break;
      case "extensions":
        extensions.value = msg.list;
        agents.value = msg.agents;
        void extensionHost.sync(msg.list);
        break;
      case "preview":
        previews.value[msg.session] = msg;
        break;
      case "container_logs":
        containerLogs.value[`${msg.session}/${msg.container}`] = msg.text;
        break;
      case "api_spec":
        apiSpecs.value[msg.session] = { source: msg.source, spec: msg.spec };
        break;
      case "api_response":
        apiResponses.value[msg.id] = { ...(msg.result ? { result: msg.result } : {}), ...(msg.error ? { error: msg.error } : {}) };
        break;
      case "me":
        me.value = msg.user;
        break;
      case "users":
        users.value = msg.list;
        break;
      case "user_token":
        issued.value = { userId: msg.userId, name: msg.name, token: msg.token };
        // our own token changed: the cookie is stale, sign in again with the new one
        if (msg.userId === me.value?.id) void login(msg.token);
        break;
      case "delivery":
        delivery.value[msg.taskId] = msg.items;
        break;
      case "rules":
        rules.value = msg.list;
        break;
      case "checks":
        checks.value = msg.list;
        break;
      case "recipes":
        recipes.value = msg.list;
        break;
      case "links":
        links.value = msg.list;
        break;
      case "history":
        externalSessions.value = { ...externalSessions.value, [msg.agent]: { sessions: msg.sessions, ...(msg.error ? { error: msg.error } : {}), loading: false } };
        break;
      case "handoffs":
        handoffs.value = msg.list;
        break;
      case "contract":
        contracts.value[msg.taskId] = msg.versions;
        break;
      case "quota":
        quota.value = msg.pools;
        break;
      case "workspaces":
        workspaces.value = msg.list;
        workspacesLoaded.value = true;
        if (wantedName) {
          const made = msg.list.find((w) => w.name === wantedName);
          if (made) {
            wantedName = null;
            openWorkspace(made.id);
            view.value = { kind: "workspace" };
          }
        }
        break;
      case "repos":
        repos.value = msg.list;
        break;
      case "tasks":
        tasks.value = msg.list;
        if (view.value.kind === "task" && !msg.list.some((t) => t.id === (view.value as { id: string }).id)) view.value = { kind: "session" };
        break;
      case "comments":
        comments.value[msg.session] = msg.list;
        break;
      case "pong":
        break;
      case "error":
        toast.error(msg.message);
        break;
    }
  }

  /** Tells the daemon which workspace this window shows, so it only sends that workspace's sessions and tasks; "" (none known yet) shows no workspace's data. */
  let scoped: string | undefined;
  function syncScope() {
    scoped = workspace.value?.id;
    send({ t: "hello", protocol: PROTOCOL_VERSION, workspaceId: workspace.value?.id ?? "", cursors });
  }
  watch(() => workspace.value?.id, (id) => {
    if (connected.value && id !== scoped) syncScope();
  });
  /** A newer UI build on the server (a release, a rebuild): reload this page so it never runs against a daemon it does not match. Waits while the person has typed something. */
  async function reloadIfNewBuild() {
    const mine = document.querySelector('script[type="module"][src]')?.getAttribute("src");
    if (!mine) return; // dev server
    const theirs = await fetch("/api/version", { cache: "no-store" }).then((r) => (r.ok ? r.json() : undefined), () => undefined) as { ui?: string; protocol?: number } | undefined;
    if (theirs?.protocol !== undefined && theirs.protocol !== PROTOCOL_VERSION && theirs.ui === mine) incompatible.value = { server: theirs.protocol, client: PROTOCOL_VERSION }; // same build, other protocol: reloading cannot help
    if (!theirs?.ui || theirs.ui === mine) return;
    const typing = [...document.querySelectorAll("textarea, input")].some((e) => (e as HTMLInputElement).value?.trim() && (e as HTMLInputElement).type !== "hidden");
    if (typing && document.visibilityState === "visible") return; // checked again within a minute
    location.reload();
  }
  function connect() {
    const proto = location.protocol === "https:" ? "wss" : "ws";
    ws = new WebSocket(`${proto}://${location.host}/ws`);
    let opened = false;
    ws.onopen = () => {
      void reloadIfNewBuild();
      opened = true;
      connected.value = true;
      syncScope();
    };
    ws.onclose = async (e) => {
      connected.value = false;
      // 4401 = our token was revoked or rotated; a socket that never opened may be a refused login.
      if (e.code === 4401 || !opened) {
        const alive = await fetch("/api/me").then((r) => r.ok, () => true);
        if (!alive) {
          auth.value = "anonymous";
          me.value = undefined;
          return;
        }
      }
      setTimeout(connect, 1500);
    };
    ws.onmessage = (m) => {
      lastHeard = Date.now();
      let msg: unknown;
      try {
        msg = JSON.parse(m.data);
      } catch {
        return;
      }
      if (!isServerMessage(msg)) return void console.warn("maalem: ignored a message of an unknown type", (msg as { t?: unknown } | null)?.t);
      onMessage(msg);
    };
  }

  // A tab put to sleep (or a laptop that slept) keeps a socket that looks open but is dead: the daemon went on working
  // and nothing arrives. On waking, and every 20 s while visible, ask the daemon; no answer in 4 s means reconnect.
  let lastHeard = Date.now();
  function checkAlive() {
    if (auth.value !== "ready") return;
    if (!ws || ws.readyState > WebSocket.OPEN) return void (ws = undefined, connect()); // closed while we were not looking
    if (ws.readyState !== WebSocket.OPEN) return;
    const asked = Date.now();
    send({ t: "ping" });
    setTimeout(() => {
      if (lastHeard >= asked || ws?.readyState !== WebSocket.OPEN) return;
      // dead: do not wait for a close handshake that may never come; the cursors replay what was missed
      const dead = ws;
      dead.onclose = null;
      dead.close();
      connected.value = false;
      connect();
    }, 4000);
  }
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && checkAlive());
    document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && void reloadIfNewBuild());
    setInterval(() => void reloadIfNewBuild(), 60_000);
    window.addEventListener("online", checkAlive);
    window.addEventListener("pageshow", checkAlive);
    setInterval(() => document.visibilityState === "visible" && checkAlive(), 20_000);
  }

  async function login(token: string): Promise<boolean> {
    loginError.value = "";
    const r = await fetch("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token }) }).catch(() => undefined);
    if (!r?.ok) {
      loginError.value = r?.status === 429 ? t("store.tooManyAttempts") : t("store.invalidToken");
      return false;
    }
    await start();
    return true;
  }
  async function logout() {
    await fetch("/api/logout", { method: "POST" }).catch(() => {});
    ws?.close();
    me.value = undefined;
    auth.value = "anonymous";
  }
  async function start() {
    if (ws && ws.readyState <= WebSocket.OPEN) return; // already connected: the cookie was refreshed, the socket stays
    auth.value = "ready";
    try {
      defaultRepo.value = ((await (await fetch("/api/config")).json()) as { defaultRepo: string }).defaultRepo;
    } catch {
      /* daemon without config endpoint */
    }
    connect();
  }
  async function init() {
    // A link printed by the daemon carries the token in the fragment: use it, then remove it from the address bar and history.
    const frag = new URLSearchParams(location.hash.slice(1)).get("token");
    if (frag) {
      history.replaceState(null, "", location.pathname + location.search);
      if (await login(frag)) return;
    }
    const ok = await fetch("/api/me").then((r) => r.ok, () => false);
    if (ok) await start();
    else auth.value = "anonymous";
  }
  const userName = (id?: string) => {
    if (!id) return "";
    if (id.startsWith("agent:")) return t("store.reviewerAgent");
    const key = id.startsWith("user:") ? id.slice(5) : id;
    return users.value.find((u) => u.id === key)?.name ?? t("store.formerMember");
  };
  const isAdmin = computed(() => me.value?.role === "admin");
  const showTeam = () => (view.value = { kind: "team" });
  const showSettings = () => (view.value = { kind: "settings" });
  const teamAction = (m: Extract<ClientMessage, { t: `user_${string}` }>) => send(m);
  const dismissIssued = () => (issued.value = undefined);

  function select(id: string) {
    selectedId.value = id;
    markSeen(id);
    const w = sessions.value.find((s) => s.id === id)?.workspaceId;
    if (w && w !== workspace.value?.id) openWorkspace(w);
    view.value = { kind: "session" };
    mobileDetail.value = true; // phone layout: open the session full screen
    refreshDiff();
  }
  function loadFiles() {
    if (selectedId.value) send({ t: "files", session: selectedId.value });
  }
  function openFile(path: string) {
    if (!selectedId.value) return;
    openPath.value[selectedId.value] = path;
    send({ t: "file", session: selectedId.value, path });
  }
  const currentFile = computed(() => {
    const sid = selectedId.value;
    const path = sid ? openPath.value[sid] : null;
    return sid && path ? { path, ...(fileContent.value[fileKey(sid, path)] ?? null) } : null;
  });
  const sessionComments = computed(() => comments.value[selectedId.value ?? ""] ?? []);
  const openComments = computed(() => sessionComments.value.filter((c) => c.status === "open"));
  function addComment(c: { path: string; side: "old" | "new"; line: number; lineText: string; text: string }) {
    if (selectedId.value) send({ t: "comment_add", session: selectedId.value, ...c });
  }
  function removeComment(id: string) {
    if (selectedId.value) send({ t: "comment_delete", session: selectedId.value, id });
  }
  /** Another agent reads this session's diff and proposes review comments; a person accepts or dismisses each one. */
  function startReview(agent?: string, model?: string) {
    if (selectedId.value) send({ t: "review_start", session: selectedId.value, agent: agent || undefined, model: model || undefined });
  }
  const proposedComments = computed(() => sessionComments.value.filter((c) => c.status === "proposed"));
  function setCommentStatus(id: string, status: "open" | "resolved") {
    if (selectedId.value) send({ t: "comment_status", session: selectedId.value, id, status });
  }
  /** The daemon builds the prompt from the stored open comments and marks them "sent" once the agent accepts it. */
  function sendReview(general: string) {
    if (selectedId.value) send({ t: "review_send", session: selectedId.value, general: general.trim() || undefined });
  }
  function refreshDiff() {
    if (selectedId.value) send({ t: "diff", session: selectedId.value });
  }
  function createSession(o: { repoIds?: string[]; taskId?: string; repo?: string; prompt?: string; agent?: string; racers?: { agent: string; model?: string }[]; recipeId?: string; input?: string; adopt?: string }) {
    view.value = { kind: "session" };
    send({ t: "create", workspaceId: workspace.value?.id, repoIds: o.repoIds?.length ? o.repoIds : undefined, taskId: o.taskId, repo: o.repo || undefined, prompt: o.prompt || undefined, agent: o.racers ? undefined : o.agent || undefined, racers: o.racers, recipeId: o.recipeId || undefined, input: o.input || undefined, adopt: o.adopt || undefined });
  }
  /** Ends a race: this session stays, the other racers and their worktrees are removed. */
  const keepRacer = (session: string) => send({ t: "race_keep", session });
  const raceOf = (raceId: string) => sessions.value.filter((s) => s.raceId === raceId);
  const showRace = (id: string) => { view.value = { kind: "race", id }; };
  const showTask = (id: string) => (view.value = { kind: "task", id });
  /** Another workspace needs another window. */
  const openWorkspaceWindow = (id: string) => window.open(`${location.origin}/?w=${encodeURIComponent(id)}`, "_blank");
  const showWorkspace = () => (view.value = { kind: "workspace" });
  function openWorkspace(id: string) {
    workspaceId.value = id;
    sessionStorage.setItem("maalem.workspace", id);
    localStorage.setItem("maalem.workspace", id);
    const url = new URL(location.href);
    url.searchParams.set("w", id);
    history.replaceState(null, "", url);
    if (selectedId.value && sessions.value.find((s) => s.id === selectedId.value)?.workspaceId !== id) selectedId.value = null;
    if (view.value.kind === "task") view.value = { kind: "session" };
  }
  function createWorkspace(name: string) {
    wantedName = name;
    send({ t: "workspace_create", name });
  }
  const renameWorkspace = (id: string, name: string) => send({ t: "workspace_rename", id, name });
  const deleteWorkspace = (id: string) => send({ t: "workspace_delete", id });
  const addWorkspaceRepo = (id: string, o: { repoId?: string; path?: string }) => send({ t: "workspace_add_repo", id, ...o });
  const removeWorkspaceRepo = (id: string, repoId: string) => send({ t: "workspace_remove_repo", id, repoId });
  const listDirs = (path?: string) => send({ t: "dir_list", path });
  const addRepo = (path: string) => send({ t: "repo_add", path });
  const removeRepo = (id: string) => send({ t: "repo_remove", id });
  const createTask = (title: string, description: string, repoIds: string[]) => send({ t: "task_create", title, description, repoIds, workspaceId: workspace.value?.id });
  const updateTask = (id: string, patch: { title?: string; description?: string; status?: "open" | "done"; repoIds?: string[] }) => send({ t: "task_update", id, ...patch });
  const deleteTask = (id: string) => send({ t: "task_delete", id });
  const setSessionTask = (session: string, taskId: string | null) => send({ t: "session_task", session, taskId });
  const pendingHandoffs = computed(() => handoffs.value.filter((h) => h.status === "pending"));
  const decideHandoff = (id: string, decision: "approve" | "reject", o: { text?: string; reason?: string } = {}) => send({ t: "handoff_decide", id, decision, ...o });
  const saveContract = (taskId: string, content: string, summary: string, notify: boolean) => send({ t: "contract_save", taskId, content, summary: summary || undefined, notify });
  /** "Login [back+front]" style label for a session id. */
  const sessionLabel = (id?: string) => {
    const s = sessions.value.find((x) => x.id === id);
    return s ? `${s.title} [${s.mounts.map((m) => m.name).join("+")}]` : (id ?? "?");
  };
  const wsLinks = computed(() => links.value.filter((l) => l.workspaceId === workspace.value?.id));
  const linksOf = (sessionId: string) => wsLinks.value.filter((l) => (l.from.kind === "maalem" && l.from.id === sessionId) || (l.to.kind === "maalem" && l.to.id === sessionId));
  function loadHistory(agent = "claude-code") {
    externalSessions.value = { ...externalSessions.value, [agent]: { sessions: externalSessions.value[agent]?.sessions ?? [], loading: true } };
    send({ t: "history_list", agent });
  }
  const addLink = (from: LinkEnd, to: LinkEnd, kind: LinkKind, note?: string) => workspace.value && send({ t: "link_add", workspaceId: workspace.value.id, from, to, kind, ...(note?.trim() ? { note: note.trim() } : {}) });
  const deleteLink = (id: string) => send({ t: "link_delete", id });
  const linkContext = (id: string, session: string) => send({ t: "link_context", id, session });
  /** Try an agent on the daemon's machine; `withReply` also sends it one short message. Admin only. */
  type AgentCheckOut = { ok: boolean; steps: AgentCheckStep[]; reply?: string; error?: string };
  const agentChecks = new Map<string, (r: AgentCheckOut) => void>();
  let checkSeq = 0;
  function checkAgent(agent: string, withReply: boolean) {
    const id = `c${++checkSeq}`;
    return new Promise<AgentCheckOut>((resolve) => {
      agentChecks.set(id, resolve);
      send({ t: "agent_check", id, agent, withReply });
      setTimeout(() => agentChecks.delete(id) && resolve({ ok: false, steps: [], error: t("store.testExpired") }), 150_000);
    });
  }
  /** Clone a remote repository on the daemon's machine and add it to a workspace. */
  const clones = new Map<string, (r: { repoId?: string; error?: string }) => void>();
  function cloneRepo(url: string, workspaceId?: string) {
    return new Promise<{ repoId?: string; error?: string }>((resolve) => {
      clones.set(url, resolve);
      send({ t: "repo_clone", url, ...(workspaceId ? { workspaceId } : {}) });
      setTimeout(() => clones.delete(url) && resolve({ error: t("store.cloneExpired") }), 310_000);
    });
  }
  /** Text search in the selected session's worktree, or in a repository's checkout. Resolves with the daemon's answer (an error is in the result). */
  type SearchOptsIn = { id: string; query: string; regex: boolean; caseSensitive: boolean; wholeWord: boolean; include: string; exclude: string };
  const searches = new Map<string, (r: { hits: SearchHit[]; truncated: boolean; error?: string }) => void>();
  let searchSeq = 0;
  function search(scope: { session: string } | { repo: string }, o: Omit<SearchOptsIn, "id">) {
    const id = `s${++searchSeq}`;
    return new Promise<{ hits: SearchHit[]; truncated: boolean; error?: string }>((resolve) => {
      searches.set(id, resolve);
      send("session" in scope ? { t: "search", session: scope.session, id, ...o } : { t: "repo_search", repo: scope.repo, id, ...o });
      setTimeout(() => searches.delete(id) && resolve({ hits: [], truncated: false, error: t("store.searchExpired") }), 20_000);
    });
  }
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
  let reqSeq = 0;
  /** Send one HTTP request through the daemon; resolves with its answer. */
  function apiRequest(call: { method: string; url: string; headers: { name: string; value: string }[]; body?: string }): Promise<{ result?: ApiResult; error?: string }> {
    const session = selectedId.value;
    if (!session) return Promise.resolve({ error: "no session" });
    const id = `q${Date.now().toString(36)}${++reqSeq}`;
    delete apiResponses.value[id];
    send({ t: "api_request", session, id, ...call });
    return new Promise((resolve) => {
      const stop = watch(
        () => apiResponses.value[id],
        (r) => {
          if (!r) return;
          stop();
          clearTimeout(timer);
          resolve(r);
        },
      );
      const timer = setTimeout(() => (stop(), resolve({ error: "no answer from the daemon" })), 30_000);
    });
  }
  const inspectDelivery = (taskId: string) => send({ t: "delivery_inspect", taskId });
  const setTaskOrder = (taskId: string, order: string[]) => send({ t: "task_order", taskId, order });
  const deliver = (m: Extract<ClientMessage, { t: `delivery_${string}` }>) => send(m);
  const taskOf = (taskId?: string) => tasks.value.find((t) => t.id === taskId);
  function prompt(text: string) {
    if (selectedId.value) send({ t: "prompt", session: selectedId.value, text });
  }
  function decide(permissionId: string, optionId: string | null) {
    if (selectedId.value) send({ t: "permission", session: selectedId.value, id: permissionId, optionId });
  }
  function resume() {
    if (selectedId.value) send({ t: "resume", session: selectedId.value });
  }
  /** Set while the title of this session is being edited in the session header. */
  const renaming = ref<string | null>(null);
  function renameSession(id: string, title: string) {
    send({ t: "session_rename", session: id, title });
  }
  function cancel() {
    if (selectedId.value) send({ t: "cancel", session: selectedId.value });
  }

  return { incompatible, workspacesLoaded, links, renaming, renameSession, wsLinks, linksOf, externalSessions, loadHistory, addLink, deleteLink, linkContext, checkAgent, cloneRepo, search, showUsage, wsRecipes, addRecipe, deleteRecipe, startReview, proposedComments, send, keepRacer, raceOf, showRace, wsChecks, checkResults, requireChecks, gateFor, runChecks, addCheck, deleteCheck, wsRules, addRule, deleteRule, queue, cancelQueued, moveQueued, attention, markSeen, settingSchema, settingsApp, settingsUser, settingsWs, setting, setSetting, showSettings, extensions, agents, openWorkspaceWindow, meta, quota, fetchQuota, setConfig, workspaces, workspace, wsRepos, wsSessions, wsTasks, showWorkspace, openWorkspace, createWorkspace, renameWorkspace, deleteWorkspace, addWorkspaceRepo, removeWorkspaceRepo, dirListing, listDirs, repoFiles, refreshRepo, loadRepoFile, repoFile, loadSessionFile, sessionFile, previews, containerLogs, apiSpecs, apiResponses, scanPreview, dockerLogs, dockerAction, loadApi, apiRequest, changedFiles, auth, loginError, me, users, issued, login, logout, userName, isAdmin, showTeam, teamAction, dismissIssued, delivery, inspectDelivery, setTaskOrder, deliver, handoffs, contracts, pendingHandoffs, decideHandoff, saveContract, sessionLabel, repos, tasks, view, showTask, addRepo, removeRepo, createTask, updateTask, deleteTask, setSessionTask, taskOf, connected, sessions, selectedId, selected, events, diffs, defaultRepo, files, openPath, sessionComments, openComments, addComment, removeComment, setCommentStatus, sendReview, currentFile, loadFiles, openFile, transcript, pendingTotal, init, select, refreshDiff, createSession, prompt, decide, cancel, resume };
});
