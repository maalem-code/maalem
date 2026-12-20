import { DEFAULT_AGENT, checksGate, foldChecks, foldPromptQueue, isServerMessage, PROTOCOL_VERSION, resolveSetting, type SettingDef, type SettingScope, type SettingValue, type SettingValues } from "@maalem/protocol";
import type { ExternalSession, LinkEnd, LinkKind, SessionLink, AgentCheckStep, SearchHit, AgentSummary, ApprovalRule, CheckDef, Recipe, ExtensionSummary, ApiResult, ApiSpec, ClientMessage, ContractVersion, DeliveryItem, UserInfo, HandoffInfo, RepoInfo, ReviewComment, ServerMessage, SessionEvent, QuotaPoolInfo, SessionSummary, TaskInfo, WorkspaceInfo } from "@maalem/protocol";
import { mobileDetail } from "@/lib/mobile";
import { isTyping, judgeBuild, shouldReloadForProtocol } from "@/lib/buildcheck";
import { Connection } from "@/lib/connection";
import { RelaySocket } from "@/lib/relaysocket";
import type { RelayDaemonInfo, RelayLinkStatus, RelayUserInfo } from "@maalem/protocol";
import { createSessionLog } from "@/lib/sessionlog";
import { createSeen } from "@/lib/seen";
import { createRpc } from "@/lib/rpc";
import { createNotifier } from "@/lib/notifier";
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
  // each session's event log, its replay cursor and when its last turn ended (lib/sessionlog.ts)
  // answers that arrive later as separate messages (agent test, clone, search, API request): lib/rpc.ts
  const rpc = createRpc();
  const log = createSessionLog();
  const { events, lastTurnEnd, cursors } = log;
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
  const auth = ref<"checking" | "anonymous" | "daemons" | "ready">("checking");
  /** Set when this page is served by the hosted service: the signed-in person and their daemons (the page then reaches one daemon through the service). */
  const relay = ref<{ user: RelayUserInfo; daemons: RelayDaemonInfo[] }>();
  /** This daemon's own link to a hosted service (admins only receive it). */
  const relayLink = ref<RelayLinkStatus>({ state: "off" });
  const connectRelay = (url: string) => send({ t: "relay_connect", url });
  const disconnectRelay = () => send({ t: "relay_disconnect" });
  const RELAY_KEY = "maalem.relayDaemon";
  let relayDaemon: string | undefined;
  let relayTimer: ReturnType<typeof setInterval> | undefined;
  const loginError = ref("");
  const me = ref<UserInfo>();
  const users = ref<UserInfo[]>([]);
  /** A token just issued by the server (shown once to the admin who asked, or to oneself after a rotation). */
  const issued = ref<{ userId: string; name: string; token: string }>();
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

  let conn: Connection | undefined;

  const selected = computed(() => sessions.value.find((s) => s.id === selectedId.value) ?? null);
  const meta = computed(() => sessionMeta(events[selectedId.value ?? ""] ?? []));
  /** The account's usage limits, as last read from (or pushed by) the agent. */
  const quota = ref<QuotaPoolInfo[] | null>(null);
  const fetchQuota = () => selectedId.value && send({ t: "quota_status", session: selectedId.value });
  const setConfig = (configId: string, value: string | boolean) => selectedId.value && send({ t: "session_config", session: selectedId.value, configId, value });
  const transcript = computed(() => buildTranscript(events[selectedId.value ?? ""] ?? []));
  // Attention inbox: a view of session state (lib/attention.ts). What the human has looked at is remembered per browser.
  const { seenAt, lastVisit, touchVisit, markSeen } = createSeen(localStorage);
  addEventListener("blur", touchVisit);
  addEventListener("pagehide", touchVisit);
  setInterval(() => document.hasFocus() && touchVisit(), 30_000);
  const attention = computed(() => attentionItems({ sessions: wsSessions.value, handoffs: handoffs.value.filter((h) => !h.taskId || tasks.value.some((t) => t.id === h.taskId)), lastTurnEnd, seenAt: seenAt.value, lastVisit: lastVisit.value }));
  // looking at the session that just finished is looking at it
  watch([() => lastTurnEnd[selectedId.value ?? ""], view], () => {
    if (selectedId.value && view.value.kind === "session" && document.hasFocus()) markSeen(selectedId.value);
  });
  watch(attention, (items) => {
    document.title = `${items.length ? `(${items.length}) ` : ""}${workspace.value ? `${workspace.value.name} — Maalem` : "Maalem"}`;
  });
  // Desktop notification for what newly needs the human, when asked for (user setting) and not already looking at it.
  const notifier = createNotifier();
  watch(connected, () => notifier.quiet());
  watch(attention, (items) => {
    const supported = typeof Notification !== "undefined";
    const show = notifier.pick(items, { enabled: setting<boolean>("ui.notifications") === true, focused: document.hasFocus(), selectedId: selectedId.value, supported });
    if (!show.length) return;
    if (Notification.permission === "default") void Notification.requestPermission();
    if (Notification.permission === "granted") for (const i of show) new Notification(`Maalem — ${i.title}`, { body: ATTENTION_LABEL[i.kind] });
  });
  /** Prompts of the selected session waiting for the agent (see `foldPromptQueue`). */
  const queue = computed(() => foldPromptQueue(events[selectedId.value ?? ""] ?? []));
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
  const checkResults = computed(() => foldChecks(events[selectedId.value ?? ""] ?? []));
  const requireChecks = computed(() => setting<boolean>("checks.requireForMerge") === true);
  /** Would the merge of this session's mount be allowed by the checks (only meaningful when `requireChecks`)? */
  const gateFor = (sessionId: string, mount: string) => checksGate(checks.value.filter((c) => c.workspaceId === sessions.value.find((s) => s.id === sessionId)?.workspaceId), foldChecks(events[sessionId] ?? []), mount);
  const runChecks = (checkId?: string) => selectedId.value && send({ t: "check_run", session: selectedId.value, ...(checkId ? { checkId } : {}) });
  const addCheck = (name: string, command: string) => workspace.value && send({ t: "check_add", workspaceId: workspace.value.id, name, command });
  const deleteCheck = (id: string) => send({ t: "check_delete", id });
  const pendingTotal = computed(() => wsSessions.value.reduce((n, s) => n + s.pendingApprovals, 0));

  function send(msg: ClientMessage) {
    conn?.send(msg);
  }

  /** Set when the daemon speaks another protocol version than this page: the page cannot work until it is reloaded. */
  const incompatible = ref<{ server: number; client: number } | undefined>();
  function onMessage(msg: ServerMessage) {
    switch (msg.t) {
      case "incompatible": {
        incompatible.value = { server: msg.server, client: msg.client };
        // a newer page build is probably on the server: fetch it, once a minute at most (a loop would hammer a daemon that is simply older)
        const last = Number(sessionStorage.getItem("maalem.incompatibleReload") ?? 0);
        if (shouldReloadForProtocol({ lastReloadAt: last, now: Date.now(), typing: isTyping() })) {
          sessionStorage.setItem("maalem.incompatibleReload", String(Date.now()));
          location.reload();
        }
        break;
      }
      case "sessions":
        sessions.value = msg.list;
        break;
      case "event":
        log.add(msg.session, msg.ev);
        break;
      case "events":
        log.replay(msg.session, msg.list);
        break;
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
        rpc.answer(msg.id, { ok: msg.ok, steps: msg.steps, reply: msg.reply });
        break;
      }
      case "clone_result": {
        rpc.answer(msg.url, { repoId: msg.repoId, error: msg.error });
        break;
      }
      case "search_result": {
        rpc.answer(msg.id, { hits: msg.hits, truncated: msg.truncated, error: msg.error });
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
        rpc.answer(msg.id, { ...(msg.result ? { result: msg.result } : {}), ...(msg.error ? { error: msg.error } : {}) });
        break;
      case "me":
        me.value = msg.user;
        break;
      case "users":
        users.value = msg.list;
        break;
      case "relay_status":
        relayLink.value = msg.status;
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
    const theirs = (await fetch("/api/version", { cache: "no-store" }).then((r) => (r.ok ? r.json() : undefined), () => undefined)) as { ui?: string; protocol?: number } | undefined;
    const verdict = judgeBuild({ mine: document.querySelector('script[type="module"][src]')?.getAttribute("src"), theirs, clientProtocol: PROTOCOL_VERSION, typing: isTyping(), visible: document.visibilityState === "visible" });
    if (typeof verdict === "object") incompatible.value = verdict.incompatible;
    else if (verdict === "reload") location.reload();
    // "wait": the person is typing; asked again within a minute
  }
  function connect() {
    const viaDaemon = relayDaemon;
    conn ??= new Connection({
      url: () => `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}${viaDaemon ? "/app/ws" : "/ws"}`,
      ...(viaDaemon ? { makeSocket: (u: string) => new RelaySocket(u, viaDaemon) } : {}),
      onConnected: (v) => (connected.value = v),
      onOpen: () => {
        void reloadIfNewBuild();
        syncScope();
      },
      onMessage: (msg) => {
        if (!isServerMessage(msg)) return void console.warn("maalem: ignored a message of an unknown type", (msg as { t?: unknown } | null)?.t);
        onMessage(msg);
      },
      onClosed: async ({ code, opened }) => {
        // 4401 = our token was revoked or rotated; a socket that never opened may be a refused login.
        if (code === 4401 || !opened) {
          const alive = await fetch("/api/me").then((r) => r.ok, () => true);
          if (!alive) {
            if (relay.value) return void (location.href = "/auth/github"), false; // the service's cookie expired: sign in with GitHub again
            auth.value = "anonymous";
            me.value = undefined;
            return false;
          }
        }
        return true;
      },
    });
    conn.connect();
  }

  // A tab put to sleep (or a laptop that slept) keeps a socket that looks open but is dead (see Connection.checkAlive).
  const checkAlive = () => auth.value === "ready" && conn?.checkAlive();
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
  async function refreshDaemons() {
    const r = await fetch("/api/daemons").catch(() => undefined);
    if (r?.status === 401) return void (location.href = "/auth/github");
    if (r?.ok && relay.value) relay.value.daemons = ((await r.json()) as { daemons: RelayDaemonInfo[] }).daemons;
  }
  function chooseDaemon(id: string) {
    relayDaemon = id;
    sessionStorage.setItem(RELAY_KEY, id);
    conn?.close();
    conn = undefined;
    auth.value = "ready";
    connect();
  }
  /** Back to the list of daemons. */
  function leaveDaemon() {
    relayDaemon = undefined;
    sessionStorage.removeItem(RELAY_KEY);
    conn?.close();
    conn = undefined;
    connected.value = false;
    me.value = undefined;
    auth.value = "daemons";
    void refreshDaemons();
  }
  async function initRelay(user: RelayUserInfo) {
    relay.value = { user, daemons: [] };
    await refreshDaemons();
    relayTimer ??= setInterval(() => auth.value === "daemons" && void refreshDaemons(), 5000);
    const again = sessionStorage.getItem(RELAY_KEY);
    if (again && relay.value.daemons.some((d) => d.id === again)) chooseDaemon(again);
    else auth.value = "daemons";
  }
  async function logout() {
    if (relay.value) {
      conn?.close();
      await fetch("/auth/logout", { method: "POST" }).catch(() => {});
      sessionStorage.removeItem(RELAY_KEY);
      return void location.assign("/");
    }
    await fetch("/api/logout", { method: "POST" }).catch(() => {});
    conn?.close();
    conn = undefined;
    me.value = undefined;
    auth.value = "anonymous";
  }
  async function start() {
    if (conn && (conn.state === "open" || conn.state === "connecting")) return; // already connected: the cookie was refreshed, the socket stays
    auth.value = "ready";
    connect();
  }
  async function init() {
    // served by the hosted service: the person is already signed in there, and picks a daemon
    const asked = await fetch("/api/me").then((r) => (r.ok ? r.json() : undefined), () => undefined) as { relay?: boolean; user?: RelayUserInfo } | undefined;
    if (asked?.relay && asked.user) return initRelay(asked.user);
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
  function loadHistory(agent: string = DEFAULT_AGENT) {
    externalSessions.value = { ...externalSessions.value, [agent]: { sessions: externalSessions.value[agent]?.sessions ?? [], loading: true } };
    send({ t: "history_list", agent });
  }
  const addLink = (from: LinkEnd, to: LinkEnd, kind: LinkKind, note?: string) => workspace.value && send({ t: "link_add", workspaceId: workspace.value.id, from, to, kind, ...(note?.trim() ? { note: note.trim() } : {}) });
  const deleteLink = (id: string) => send({ t: "link_delete", id });
  const linkContext = (id: string, session: string) => send({ t: "link_context", id, session });
  /** Try an agent on the daemon's machine; `withReply` also sends it one short message. Admin only. */
  type AgentCheckOut = { ok: boolean; steps: AgentCheckStep[]; reply?: string; error?: string };
  function checkAgent(agent: string, withReply: boolean) {
    const id = rpc.id("c");
    return rpc.expect<AgentCheckOut>(id, 150_000, { ok: false, steps: [], error: t("store.testExpired") }, () => send({ t: "agent_check", id, agent, withReply }));
  }
  /** Clone a remote repository on the daemon's machine and add it to a workspace. */
  function cloneRepo(url: string, workspaceId?: string) {
    // the answer repeats the url, so the url is the key
    return rpc.expect<{ repoId?: string; error?: string }>(url, 310_000, { error: t("store.cloneExpired") }, () => send({ t: "repo_clone", url, ...(workspaceId ? { workspaceId } : {}) }));
  }
  /** Text search in the selected session's worktree, or in a repository's checkout. Resolves with the daemon's answer (an error is in the result). */
  type SearchOptsIn = { id: string; query: string; regex: boolean; caseSensitive: boolean; wholeWord: boolean; include: string; exclude: string };
  function search(scope: { session: string } | { repo: string }, o: Omit<SearchOptsIn, "id">) {
    const id = rpc.id("s");
    return rpc.expect<{ hits: SearchHit[]; truncated: boolean; error?: string }>(id, 20_000, { hits: [], truncated: false, error: t("store.searchExpired") }, () =>
      send("session" in scope ? { t: "search", session: scope.session, id, ...o } : { t: "repo_search", repo: scope.repo, id, ...o }),
    );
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
  /** Send one HTTP request through the daemon; resolves with its answer. */
  function apiRequest(call: { method: string; url: string; headers: { name: string; value: string }[]; body?: string }): Promise<{ result?: ApiResult; error?: string }> {
    const session = selectedId.value;
    if (!session) return Promise.resolve({ error: "no session" });
    const id = rpc.id("q");
    return rpc.expect<{ result?: ApiResult; error?: string }>(id, 30_000, { error: "no answer from the daemon" }, () => send({ t: "api_request", session, id, ...call }));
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

  return { incompatible, workspacesLoaded, links, renaming, renameSession, wsLinks, linksOf, externalSessions, loadHistory, addLink, deleteLink, linkContext, checkAgent, cloneRepo, search, showUsage, wsRecipes, addRecipe, deleteRecipe, startReview, proposedComments, send, keepRacer, raceOf, showRace, wsChecks, checkResults, requireChecks, gateFor, runChecks, addCheck, deleteCheck, wsRules, addRule, deleteRule, queue, cancelQueued, moveQueued, attention, markSeen, settingSchema, settingsApp, settingsUser, settingsWs, setting, setSetting, showSettings, extensions, agents, openWorkspaceWindow, meta, quota, fetchQuota, setConfig, workspaces, workspace, wsRepos, wsSessions, wsTasks, showWorkspace, openWorkspace, createWorkspace, renameWorkspace, deleteWorkspace, addWorkspaceRepo, removeWorkspaceRepo, dirListing, listDirs, repoFiles, refreshRepo, loadRepoFile, repoFile, loadSessionFile, sessionFile, previews, containerLogs, apiSpecs, scanPreview, dockerLogs, dockerAction, loadApi, apiRequest, changedFiles, auth, relay, relayLink, connectRelay, disconnectRelay, chooseDaemon, leaveDaemon, loginError, me, users, issued, login, logout, userName, isAdmin, showTeam, teamAction, dismissIssued, delivery, inspectDelivery, setTaskOrder, deliver, handoffs, contracts, pendingHandoffs, decideHandoff, saveContract, sessionLabel, repos, tasks, view, showTask, addRepo, removeRepo, createTask, updateTask, deleteTask, setSessionTask, taskOf, connected, sessions, selectedId, selected, events, diffs, files, openPath, sessionComments, openComments, addComment, removeComment, setCommentStatus, sendReview, loadFiles, transcript, pendingTotal, init, select, refreshDiff, createSession, prompt, decide, cancel, resume };
});
