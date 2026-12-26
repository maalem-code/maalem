import { UNTITLED, isAdminRole, checksGate, foldChecks, foldPromptQueue, isServerMessage, PROTOCOL_VERSION, resolveSetting, type SettingDef, type SettingScope, type SettingValue, type SettingValues, type ReviewCommit, type ReviewScope } from "@maalem/protocol";
import type { PreviewState, ExternalConversation, ExternalSession, KeptSession, FolderChanges, LinkEnd, LinkKind, SessionLink, AgentCheckStep, SearchHit, AgentSummary, ApprovalRule, CheckDef, Recipe, ExtensionSummary, ApiResult, ApiSpec, ClientMessage, ContractVersion, DeliveryItem, UserInfo, HandoffInfo, RepoInfo, ReviewComment, ServerMessage, SessionEvent, QuotaPoolInfo, SessionSummary, TaskInfo, WorkspaceInfo } from "@maalem/protocol";
import { mobileDetail } from "@/lib/mobile";
import { readPlace, writePlace } from "@/lib/place";
import { isTyping, judgeBuild, shouldReloadForProtocol } from "@/lib/buildcheck";
import { Connection } from "@/lib/connection";
import { errorLevel } from "@/lib/errorlevel";
import { RtcSocket } from "@/lib/rtcsocket";
import { routeOfAddress, type Route } from "@/lib/route";
import { adoptDaemonUi, PIN_CACHE, releasePin, type DaemonFile } from "@/lib/uiadopt";
import { createBrowse } from "./slices/browse";
import type { WebReply } from "@/lib/webproxy";
import { createGovernance } from "./slices/governance";
import { createRelay } from "./slices/relay";
import { createReview } from "./slices/review";
import { createTasks } from "./slices/tasks";
import { createWorkspaces } from "./slices/workspaces";
import { createSettings } from "./slices/settings";
import type { RelayDaemonInfo, RelayLinkStatus, RelayUserInfo } from "@maalem/protocol";
import { createSessionLog } from "@/lib/sessionlog";
import { createSeen } from "@/lib/seen";
import { newestFirst } from "@/lib/sessionmeta";
import { createRpc } from "@/lib/rpc";
import { closeNotification, notificationsAllowed, notificationsSupported, showNotification, askNativeNotifications, watchNotificationClicks, type NotificationClick } from "@/lib/desktopnotify";
import { createNotifier } from "@/lib/notifier";
import { defineStore } from "pinia";
import { markRaw, computed, ref, watch } from "vue";
import { toast } from "vue-sonner";
import { t } from "@/i18n";
import { ATTENTION_LABEL, attentionItems } from "@/lib/attention";
import { buildTranscript } from "@/lib/transcript";
import { sessionMeta } from "@/lib/sessionmeta";
import * as extensionHost from "@/extensions/host";

export const useMaalem = defineStore("maalem", () => {
  const connected = ref(false);
  const listedSessions = ref<SessionSummary[]>([]);
  /** The daemon has sent the sessions of this window's workspace. */
  const listed = ref(false);
  const sessions = computed(() => listedSessions.value.map((s) => (s.title === UNTITLED ? { ...s, title: t("session.untitled") } : s)));
  /** The request for a new session the daemon has not answered yet (one at a time), and the last session opened that way. */
  const creating = ref<string | null>(null);
  const createdId = ref<string | null>(null);
  /** Sessions being deleted: out of the list at once, the daemon needs a few seconds for a large worktree. Back if it fails. */
  const removing = ref<ReadonlySet<string>>(new Set());
  const selectedId = ref<string | null>(null);
  // each session's event log, its replay cursor and when its last turn ended (lib/sessionlog.ts)
  // answers that arrive later as separate messages (agent test, clone, search, API request): lib/rpc.ts
  const rpc = createRpc();
  const webListeners = new Set<(m: WebReply) => void>();
  /** The hosted service's preview origin, when this page is served by it: the Web preview then works from anywhere. */
  const previewOrigin = ref<string>();
  /** Which Preview panels each session offers (see lib/preview.ts), and the latest one its agent asked for. */
  const previewStates = ref<Record<string, PreviewState>>({});
  const agentPreview = ref<{ session: string; panel: string; action: "show" | "hide"; url?: string }>();
  const log = createSessionLog();
  const { events, lastTurnEnd, cursors, incoming, partial, older } = log;
  const diffs = ref<Record<string, { mount: string; diff: string; status: string }[]>>({});
  /** Sessions an agent kept on the daemon's machine, by agent id (admin only). */
  /** Names the list of files the page has of each session, so that it is not sent again unchanged. */
  const fileTags: Record<string, string> = {};
  const externalSessions = ref<Record<string, { sessions: ExternalSession[]; error?: string; loading: boolean }>>({});
  // workspaces: a named set of repositories; the sidebar, tasks and new sessions are scoped to the current one
  // The workspace belongs to the window, as in VS Code: the address (?w=) wins, then this tab's own choice,
  // then the last one used anywhere (which only seeds a new window).
  const { repos, workspaces, workspacesLoaded, workspaceId, workspace, wsRepos, createWorkspace, setWorkspaces, renameWorkspace, deleteWorkspace, addWorkspaceRepo, removeWorkspaceRepo, listDirs, addRepo, removeRepo } = createWorkspaces({
    send,
    // The address (?w=) wins, then this tab's own choice, then the last one used anywhere (which only seeds a new window).
    initial: new URLSearchParams(location.search).get("w") ?? sessionStorage.getItem("maalem.workspace") ?? localStorage.getItem("maalem.workspace"),
  });
  const { tasks, handoffs, delivery, contracts, wsTasks, taskOf, createTask, updateTask, deleteTask, setSessionTask, setTaskOrder, pendingHandoffs, decideHandoff, saveContract, inspectDelivery, deliver, setTasks, setHandoffs, setDelivery, setContract } = createTasks({ send, workspace });
  const wsSessions = computed(() => newestFirst(sessions.value.filter((s) => s.workspaceId === workspace.value?.id && !removing.value.has(s.id))));
  watch(workspace, (w) => (document.title = w ? `${w.name} — Maalem` : "Maalem"), { immediate: true });

  // where the person was before a reload (lib/place.ts); the session is taken once the list has it
  const place = readPlace(sessionStorage, localStorage);
  let wanted = place.session;
  mobileDetail.value = place.detail ?? false;
  // keep a selected session that belongs to the current workspace
  watch([workspace, sessions, removing], () => {
    const mine = wsSessions.value;
    if (wanted && mine.length) {
      if (mine.some((s) => s.id === wanted)) selectedId.value = wanted;
      wanted = undefined;
    }
    if (!selectedId.value || !mine.some((s) => s.id === selectedId.value)) selectedId.value = (mine.find((s) => !s.reviewOf) ?? mine[0])?.id ?? null; // reviewers are not in the list
  });
  /** What the main panel shows: the selected session, a task page, or the repository list. */
  const view = ref<{ kind: "session" } | { kind: "task"; id: string } | { kind: "workspace" } | { kind: "settings" } | { kind: "race"; id: string } | { kind: "usage" } | { kind: "help" } | { kind: "history" } | { kind: "external"; agent: string; id?: string; resume?: boolean } | { kind: "ext"; key: string } | { kind: "audit"; scope: { session: string } | { task: string } }>({ kind: "session" });
  if (place.view) view.value = place.view as typeof view.value;
  watch([selectedId, view, mobileDetail], () => writePlace({ session: wanted ?? selectedId.value ?? undefined, view: view.value, detail: mobileDetail.value }, sessionStorage, localStorage), { deep: true });
  // accounts
  const auth = ref<"checking" | "anonymous" | "daemons" | "ready">("checking");
  const { relay, relayLink, connectRelay, disconnectRelay, refreshDaemons, init: initRelayList, choose: rememberDaemon, leave: forgetDaemon, chosen: chosenDaemon } = createRelay({ send });
  /** The page is up but its server does not answer yet. */
  const unreachable = ref(false);
  const loginError = ref("");
  const me = ref<UserInfo>();
  const users = ref<UserInfo[]>([]);
  /** A token just issued by the server (shown once to the admin who asked, or to oneself after a rotation). */
  const issued = ref<{ userId: string; name: string; token: string }>();
  // Read-only code browsing (per session): file list, which file is open, and its last known content.
  const files = ref<Record<string, string[]>>({});
  // preview: what the session produced
  const { settingSchema, settingsApp, settingsUser, settingsWs, setting, setSetting } = createSettings({ send, workspace });

  // extensions loaded by the daemon, and the agents they provide
  const extensions = ref<ExtensionSummary[]>([]);
  const agents = ref<AgentSummary[]>([]);
  extensionHost.connect({ send: (ext, type, data) => send({ t: "ext", ext, type, data }), selectedSessionId: () => selectedId.value, setting: (key) => setting(key), workspaceRepos: () => wsRepos.value.map((r) => ({ id: r.id, name: r.name })), showView: (key) => { view.value = { kind: "ext", key }; } });
  const { previews, containerLogs, apiSpecs, dirListing, repoFiles, repoContent, changedFiles, openPath, fileContent, fileKey, refreshRepo, loadRepoFile, repoFile, loadSessionFile, sessionFile, scanPreview, dockerLogs, dockerAction, loadApi, apiRequest, toolImages, loadToolImages } = createBrowse({ send, selectedId, rpc });

  const { reviewScope, setReviewScope, sessionComments, openComments, proposedComments, addComment, removeComment, setCommentStatus, startReview, sendReview, setComments } = createReview({ send, selectedId });

  let conn: Connection | undefined;

  const selected = computed(() => sessions.value.find((s) => s.id === selectedId.value) ?? null);
  const meta = computed(() => sessionMeta(events[selectedId.value ?? ""] ?? []));
  /** The account's usage limits, as last read from (or pushed by) the agent. */
  const quota = ref<QuotaPoolInfo[] | null>(null);
  const fetchQuota = () => selectedId.value && send({ t: "quota_status", session: selectedId.value });
  const setConfig = (configId: string, value: string | boolean) => selectedId.value && send({ t: "session_config", session: selectedId.value, configId, value });
  const transcript = computed(() => buildTranscript(log.conversation(selectedId.value ?? "")));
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
  watch(connected, (on) => { if (on && isAdmin.value) for (const a of Object.keys(externalSessions.value)) loadHistory(a); });
  // the connection dropped: what was asked may never have arrived, and its answer went to the old socket. The list that comes with the next one says what is true
  watch(connected, (on) => {
    if (on) return;
    removing.value = new Set();
    if (creating.value) rpc.answer(creating.value, undefined);
    for (const ref of copying) rpc.answer(ref, { failed: [], error: t("recover.cut") }); // the daemon goes on by itself
    keeping.value = undefined;
    externalSessions.value = Object.fromEntries(Object.entries(externalSessions.value).map(([k, v]) => [k, { ...v, loading: false }]));
  });
  // notifications cover every workspace: clicking one goes there
  const everywhere = computed(() => attentionItems({ sessions: sessions.value, handoffs: handoffs.value, lastTurnEnd, seenAt: seenAt.value, lastVisit: lastVisit.value }));
  /** A notification was clicked: the page brings that session forward (App.vue). */
  const notificationOpened = ref<{ session: string }>();
  function onNotification(c: NotificationClick) {
    if (c.permission && c.optionId) send({ t: "permission", session: c.session, id: c.permission, optionId: c.optionId });
    else notificationOpened.value = { session: c.session };
  }
  if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
    navigator.serviceWorker.addEventListener("message", (e) => {
      const m = e.data as ({ t?: string } & NotificationClick) | undefined;
      if (m?.t === "notification") onNotification(m);
    });
  }
  watchNotificationClicks(onNotification);
  watch(() => setting<boolean>("ui.notifications"), (on) => on && askNativeNotifications(), { immediate: true });
  let asking = new Set<string>();
  watch(everywhere, (items) => {
    const now = new Set(items.filter((i) => i.kind === "approval").map((i) => i.sessionId));
    for (const id of asking) if (!now.has(id)) void closeNotification(id);
    asking = now;
  });
  watch(everywhere, (items) => {
    const supported = notificationsSupported();
    const show = notifier.pick(items, { enabled: setting<boolean>("ui.notifications") === true, focused: document.visibilityState === "visible" && document.hasFocus(), selectedId: selectedId.value, supported });
    if (!show.length) return;
    const names = { allow: t("attention.allow"), reject: t("attention.reject") };
    void notificationsAllowed().then((ok) => {
      if (ok) for (const i of show) void showNotification(`Maalem — ${i.title}`, i, ATTENTION_LABEL[i.kind], names, onNotification);
    });
  });
  /** Prompts of the selected session waiting for the agent (see `foldPromptQueue`). */
  const queue = computed(() => foldPromptQueue(events[selectedId.value ?? ""] ?? []));
  const cancelQueued = (id: string) => selectedId.value && send({ t: "prompt_cancel", session: selectedId.value, id });
  const moveQueued = (id: string, to: number) => selectedId.value && send({ t: "prompt_move", session: selectedId.value, id, to });
  const showUsage = () => { view.value = { kind: "usage" }; };
  const { rules, checks, recipes, links, wsRules, addRule, deleteRule, wsRecipes, addRecipe, deleteRecipe, wsChecks, checkResults, requireChecks, gateFor, runChecks, addCheck, deleteCheck, wsLinks, linksOf, addLink, deleteLink, linkContext } = createGovernance({ send, workspace, sessions, events, selectedId, setting });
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
          // an adopted build would be served again: the reload is to get another one
          void (chosenDaemon() ? caches.open(PIN_CACHE).then((c) => c.delete("/pin")) : Promise.resolve()).finally(() => location.reload());
        }
        break;
      }
      case "sessions":
        listedSessions.value = msg.list;
        if (scoped) listed.value = true;
        break;
      case "event":
        log.add(msg.session, msg.ev);
        // live only: a replayed history must not reopen panels
        if (msg.ev.kind === "preview") agentPreview.value = { session: msg.session, ...(msg.ev.data as { panel: string; action: "show" | "hide"; url?: string }) };
        break;
      case "events":
        log.replay(msg.session, msg.list, msg.left, msg.from);
        break;
      case "log_earlier":
        log.earlier(msg.session, msg.list, msg.left);
        break;
      case "diff": {
        diffs.value[msg.session] = msg.parts;
        // The agent just changed files: keep an open Code view current.
        const open = openPath.value[msg.session];
        if (open) send({ t: "file", session: msg.session, path: open });
        break;
      }
      case "files":
        if (msg.files) {
          files.value[msg.session] = markRaw(msg.files); // tens of thousands of lines in a large repository: replaced as a whole, never watched one by one
          if (msg.tag) fileTags[msg.session] = msg.tag;
        }
        if (JSON.stringify(changedFiles.value[msg.session]) !== JSON.stringify(msg.changed ?? {})) changedFiles.value[msg.session] = msg.changed ?? {};
        break;
      case "web_response":
      case "web_ws":
        for (const on of webListeners) on(msg);
        break;
      case "file":
        fileContent.value[fileKey(msg.session, msg.path)] = { content: msg.content, truncated: msg.truncated, binary: msg.binary, ...(msg.mime ? { mime: msg.mime } : {}) };
        break;
      case "tool_images":
        toolImages.value[msg.toolCallId] = msg.images;
        break;
      case "dir_list":
        dirListing.value = msg;
        break;
      case "agent_check_result": {
        rpc.answer(msg.id, { ok: msg.ok, steps: msg.steps, reply: msg.reply });
        break;
      }
      case "created":
        rpc.answer(msg.ref, msg.session);
        break;
      case "clone_result": {
        rpc.answer(msg.url, { repoId: msg.repoId, error: msg.error });
        break;
      }
      case "search_result": {
        rpc.answer(msg.id, { hits: msg.hits, truncated: msg.truncated, error: msg.error });
        break;
      }
      case "repo_files":
        repoFiles.value[msg.repo] = { files: markRaw(msg.files), changed: msg.changed };
        break;
      case "repo_file":
        repoContent.value[`${msg.repo}\0${msg.path}`] = { content: msg.content, truncated: msg.truncated, binary: msg.binary, ...(msg.mime ? { mime: msg.mime } : {}) };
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
      case "preview_state":
        previewStates.value[msg.session] = { hidden: msg.hidden, shown: msg.shown, ...(msg.web ? { web: msg.web } : {}), ...(msg.api ? { api: msg.api } : {}) };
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
        setDelivery(msg.taskId, msg.items);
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
      case "kept":
        kept.value = msg.list;
        keeping.value = msg.busy;
        break;
      case "history_done":
        rpc.answer(msg.ref, { failed: msg.failed, error: msg.error, command: msg.command });
        break;
      case "history_open":
        rpc.answer(msg.ref, { view: msg.view, error: msg.error });
        break;
      case "folder_changes":
        rpc.answer(msg.ref, { folders: msg.folders, error: msg.error });
        break;
      case "review_diff":
        rpc.answer(msg.ref, { parts: msg.parts, commits: msg.commits, error: msg.error });
        break;
      case "folder_diff":
        rpc.answer(msg.ref, { diff: msg.diff, content: msg.content, error: msg.error });
        break;
      case "history":
        if (msg.recent) {
          recentByAgent.value = { ...recentByAgent.value, [msg.agent]: msg.sessions };
          break;
        }
        externalSessions.value = { ...externalSessions.value, [msg.agent]: { sessions: msg.sessions, ...(msg.error ? { error: msg.error } : {}), loading: false } };
        break;
      case "handoffs":
        setHandoffs(msg.list);
        break;
      case "contract":
        setContract(msg.taskId, msg.versions);
        break;
      case "quota":
        quota.value = msg.pools;
        break;
      case "workspaces":
        {
          const made = setWorkspaces(msg.list);
          if (made) {
            openWorkspace(made.id);
            view.value = { kind: "workspace" };
          }
        }
        break;
      case "repos":
        repos.value = msg.list;
        break;
      case "tasks":
        setTasks(msg.list);
        if (view.value.kind === "task" && !msg.list.some((t) => t.id === (view.value as { id: string }).id)) view.value = { kind: "session" };
        break;
      case "comments":
        setComments(msg.session, msg.list);
        break;
      case "pong":
        break;
      case "ui_file":
        rpc.answer(`ui:${msg.path}`, msg);
        break;
      case "error":
        removing.value = new Set(); // it may be a deletion that failed: show the session again (one still going leaves by itself)
        (errorLevel(msg.code) === "warning" ? toast.warning : toast.error)(msg.message);
        break;
    }
  }

  /** Tells the daemon which workspace this window shows, so it only sends that workspace's sessions and tasks; "" (none known yet) shows no workspace's data. */
  let scoped: string | undefined;
  function syncScope() {
    scoped = workspace.value?.id;
    send({ t: "hello", protocol: PROTOCOL_VERSION, workspaceId: workspace.value?.id ?? "", cursors, focus: selectedId.value ?? wanted, recent: true });
  }
  watch(() => workspace.value?.id, (id) => {
    if (connected.value && id !== scoped) syncScope();
  });
  /** A file of the daemon's UI build, over the channel (what the hosted service's page runs when it adopts the daemon's interface). */
  function fetchUiFile(path: string): Promise<DaemonFile | undefined> {
    return rpc
      .expect<{ found?: boolean; mime?: string; data?: string } | undefined>(`ui:${path}`, 20_000, undefined, () => send({ t: "ui_file", path }))
      .then((m) => (m?.found && m.data && m.mime ? { mime: m.mime, data: Uint8Array.from(atob(m.data), (c) => c.charCodeAt(0)) } : undefined));
  }
  /**
   * Run the interface that matches the daemon, not the service's own: see lib/uiadopt.ts. Waits while the person is typing (asked again
   * within a minute); a daemon too old to give its build gets the service's interface back.
   */
  async function adoptUi() {
    // nothing to compare without the daemon at the other end; asked again once the connection is back
    if (!connected.value) return;
    if (isTyping() && document.visibilityState === "visible") return;
    const env = {
      caches,
      worker: async () => {
        await navigator.serviceWorker.register("/ui-sw.js");
        await navigator.serviceWorker.ready;
      },
      reload: () => location.reload(),
      storage: sessionStorage,
    };
    const mine = document.querySelector('script[type="module"][src]')?.getAttribute("src") ?? undefined;
    const daemon = chosenDaemon();
    const result = await adoptDaemonUi({ mine, daemon, fetchFile: fetchUiFile, env });
    if (result === "unsupported" && connected.value) await releasePin(env, daemon);
  }
  // the service worker that serves an adopted build asks an open page to fetch the assets that were not cached at adoption
  if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
    navigator.serviceWorker.addEventListener("message", (e) => {
      const m = e.data as { t?: string; path?: string } | undefined;
      const port = e.ports[0];
      if (m?.t !== "ui-need" || !m.path || !port) return;
      if (!chosenDaemon() || !connected.value) return port.postMessage(undefined);
      void fetchUiFile(m.path).then((f) => port.postMessage(f));
    });
  }
  /** A newer UI build on the server (a release, a rebuild): reload this page so it never runs against a daemon it does not match. Waits while the person has typed something. */
  async function reloadIfNewBuild() {
    if (chosenDaemon()) return adoptUi(); // through the hosted service: the build to run is the daemon's, not the service's
    if (relay.value) return; // on the service's list of daemons: a page that adopted a daemon's build would otherwise reload every minute against the service's
    const theirs = (await fetch("/api/version", { cache: "no-store" }).then((r) => (r.ok ? r.json() : undefined), () => undefined)) as { ui?: string; protocol?: number } | undefined;
    const verdict = judgeBuild({ mine: document.querySelector('script[type="module"][src]')?.getAttribute("src"), theirs, clientProtocol: PROTOCOL_VERSION, typing: isTyping(), visible: document.visibilityState === "visible" });
    if (typeof verdict === "object") incompatible.value = verdict.incompatible;
    else if (verdict === "reload") location.reload();
    // "wait": the person is typing; asked again within a minute
  }
  /** How the page reaches its daemon, and the name to show for it; nothing for the machine's own daemon (the status bar stays hidden). */
  const route = ref<Route>();
  const remoteName = ref("");
  const viaRelayService = ref(false);
  /** The daemon is not on this machine: through the hosted service, or at an address that is not loopback. */
  const isRemote = computed(() => viaRelayService.value || (route.value !== undefined && route.value.kind !== "local"));
  let rtc: RtcSocket | undefined;
  let routeTimer: ReturnType<typeof setInterval> | undefined;
  async function refreshRoute() {
    route.value = rtc ? await rtc.route() : routeOfAddress(location);
  }
  function connect() {
    const viaDaemon = chosenDaemon();
    rtc = undefined;
    viaRelayService.value = !!viaDaemon;
    remoteName.value = (viaDaemon && relay.value?.daemons.find((d) => d.id === viaDaemon)?.name) || location.host;
    conn ??= new Connection({
      url: () => `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}${viaDaemon ? "/app/ws" : "/ws"}`,
      ...(viaDaemon ? { makeSocket: (u: string) => (rtc = new RtcSocket(u, viaDaemon)) } : {}),
      onConnected: (v) => {
        connected.value = v;
        if (!v) log.giveUpEarlier();
      },
      onOpen: () => {
        void refreshRoute();
        // the path can change under a live connection (a relay replaced by a direct one): look again from time to time
        routeTimer ??= setInterval(() => void refreshRoute(), 15_000);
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
  /** Open a daemon, in one of its workspaces if the person picked one. */
  function chooseDaemon(id: string, workspace?: string) {
    rememberDaemon(id);
    if (workspace) openWorkspace(workspace);
    conn?.close();
    conn = undefined;
    auth.value = "ready";
    connect();
  }
  /** Back to the list of daemons. */
  function leaveDaemon() {
    forgetDaemon();
    conn?.close();
    conn = undefined;
    connected.value = false;
    log.giveUpEarlier();
    me.value = undefined;
    auth.value = "daemons";
    void refreshDaemons();
  }
  async function initRelay(user: RelayUserInfo) {
    const again = await initRelayList(user, () => auth.value === "daemons");
    if (again) chooseDaemon(again);
    else auth.value = "daemons";
  }
  async function logout() {
    if (relay.value) {
      conn?.close();
      await fetch("/auth/logout", { method: "POST" }).catch(() => {});
      forgetDaemon();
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
    // No network is not "signed out": ask again until the server answers, instead of showing the sign-in page
    let answer: Response | undefined;
    while (!(answer = await fetch("/api/me").then((r) => (r.status < 500 ? r : undefined), () => undefined))) {
      unreachable.value = true;
      await new Promise((r) => setTimeout(r, 2000));
    }
    unreachable.value = false;
    // served by the hosted service: the person is already signed in there, and picks a daemon
    const asked = (answer.ok ? await answer.json() : undefined) as { relay?: boolean; user?: RelayUserInfo; preview?: string } | undefined;
    previewOrigin.value = asked?.relay ? asked.preview : undefined;
    if (asked?.relay && asked.user) return initRelay(asked.user);
    // A link printed by the daemon carries the token in the fragment: use it, then remove it from the address bar and history.
    const frag = new URLSearchParams(location.hash.slice(1)).get("token");
    if (frag) {
      history.replaceState(history.state, "", location.pathname + location.search);
      if (await login(frag)) return;
    }
    const ok = frag ? await fetch("/api/me").then((r) => r.ok, () => false) : answer.ok;
    if (ok) await start();
    else auth.value = "anonymous";
  }
  const userName = (id?: string) => {
    if (!id) return "";
    if (id.startsWith("agent:")) return t("store.reviewerAgent");
    const key = id.startsWith("user:") ? id.slice(5) : id;
    return users.value.find((u) => u.id === key)?.name ?? t("store.formerMember");
  };
  const isAdmin = computed(() => isAdminRole(me.value?.role));
  const showSettings = () => (view.value = { kind: "settings" });
  const teamAction = (m: Extract<ClientMessage, { t: `user_${string}` }>) => send(m);
  const dismissIssued = () => (issued.value = undefined);

  /** The step the selected session's conversation is at while it has not all arrived (every session has events from its start). */
  const loading = computed<{ step: "connecting" | "sessions" | "waiting" } | { step: "events"; got: number; total: number } | undefined>(() => {
    if (!listed.value) return { step: connected.value ? "sessions" : "connecting" };
    const id = selectedId.value;
    if (!id) return undefined;
    const part = incoming[id];
    if (part) return { step: "events", ...part };
    return events[id] ? undefined : { step: connected.value ? "waiting" : "connecting" };
  });

  /** Ask for the older conversation a first load left out. */
  function loadEarlier(session = selectedId.value) {
    if (!session || !connected.value) return;
    const before = log.askEarlier(session);
    if (before !== undefined) send({ t: "log_earlier", session, before });
  }

  function select(id: string) {
    wanted = undefined;
    selectedId.value = id;
    markSeen(id);
    const w = sessions.value.find((s) => s.id === id)?.workspaceId;
    if (w && w !== workspace.value?.id) openWorkspace(w);
    view.value = { kind: "session" };
    mobileDetail.value = true; // phone layout: open the session full screen
    refreshDiff();
  }
  /** Go where a proposal is reviewed: its task's page, or for a message outside any task the session that sends it. */
  function openHandoff(h: { from: string; taskId?: string }) {
    if (h.taskId) showTask(h.taskId);
    else select(h.from);
  }
  /** Open what waits in a session: its proposal when that is what waits, else the session. */
  function openAttention(sessionId: string) {
    const item = everywhere.value.find((i) => i.sessionId === sessionId);
    const h = item?.kind === "handoff" ? pendingHandoffs.value.find((x) => x.from === sessionId) : undefined;
    if (h) openHandoff(h);
    else select(sessionId);
  }
  // what the worktree holds is not only for the file tree (which may not be on screen): the documents the agent made are offered from it too
  watch([selectedId, connected, () => diffs.value[selectedId.value ?? ""]], () => { if (connected.value) loadFiles(); });
  function loadFiles() {
    const id = selectedId.value;
    if (id) send({ t: "files", session: id, ...(files.value[id] && fileTags[id] ? { known: fileTags[id] } : {}) });
  }
  const reviewDiff = (session: string, scope: ReviewScope, seq?: number) => {
    const ref = rpc.id("d");
    return rpc.expect<{ parts: { mount: string; diff: string }[]; commits: ReviewCommit[]; error?: string }>(ref, 30_000, { parts: [], commits: [], error: t("folders.expired") }, () => send({ t: "review_diff", ref, session, scope, seq }));
  };

  function refreshDiff() {
    if (selectedId.value) send({ t: "diff", session: selectedId.value });
  }
  /** Ends a session and deletes its worktrees, branches and log. */
  const removeSession = (id: string) => {
    if (!connected.value) return void toast.error(t("store.offline")); // the request would be lost, and the session hidden for nothing
    removing.value = new Set([...removing.value, id]);
    send({ t: "close", session: id, remove: true });
  };
  /** Starts a session and opens it once it runs. Resolves to its id, or to undefined when there is none (the error is shown apart). */
  async function createSession(o: { repoIds?: string[]; taskId?: string; repo?: string; prompt?: string; agent?: string; racers?: { agent: string; model?: string }[]; recipeId?: string; input?: string; adopt?: string; carry?: boolean }) {
    view.value = { kind: "session" };
    if (creating.value || !connected.value) return undefined;
    const into = workspace.value?.id;
    const ref = (creating.value = rpc.id("n"));
    const id = await rpc.expect<string | undefined>(ref, o.adopt ? 600_000 : 120_000, undefined, () => send({ t: "create", ref, workspaceId: into, repoIds: o.repoIds?.length ? o.repoIds : undefined, taskId: o.taskId, repo: o.repo || undefined, prompt: o.prompt || undefined, agent: o.racers ? undefined : o.agent || undefined, racers: o.racers, recipeId: o.recipeId || undefined, input: o.input || undefined, adopt: o.adopt || undefined, carry: o.carry || undefined }));
    creating.value = null;
    if (id && workspace.value?.id === into) {
      select(id);
      createdId.value = id;
    }
    return id;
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
    history.replaceState(history.state, "", url);
    if (selectedId.value && sessions.value.find((s) => s.id === selectedId.value)?.workspaceId !== id) selectedId.value = null;
    if (view.value.kind === "task") view.value = { kind: "session" };
  }
  /** "Login [back+front]" style label for a session id. */
  const sessionLabel = (id?: string) => {
    const s = sessions.value.find((x) => x.id === id);
    return s ? `${s.title} [${s.mounts.map((m) => m.name).join("+")}]` : (id ?? "?");
  };
  /** Whose kept sessions the history page shows (any agent with `hasHistory`). */
  const pickedHistoryAgent = ref("");
  const withHistory = computed(() => agents.value.filter((a) => a.hasHistory));
  const historyAgent = computed({ get: () => withHistory.value.find((a) => a.id === pickedHistoryAgent.value)?.id ?? withHistory.value[0]?.id ?? "", set: (v) => (pickedHistoryAgent.value = v) });
  /** Sessions run outside Maalem lately, for the session menu (admin only). */
  const recentByAgent = ref<Record<string, ExternalSession[]>>({});
  const recentExternal = computed(() => withHistory.value.flatMap((a) => (recentByAgent.value[a.id] ?? []).map((s) => ({ ...s, agent: a.id }))).sort((a, b) => b.updatedAt - a.updatedAt));
  const loadRecent = () => { if (isAdmin.value) for (const a of withHistory.value) send({ t: "history_list", agent: a.id, recentMs: 7 * 86_400_000 }); };
  /** `resume`: with the form to go on with it here already open. */
  const showExternal = (agent: string, id?: string, resume = false) => { view.value = { kind: "external", agent, ...(id ? { id } : {}), ...(resume ? { resume } : {}) }; };
  /** Copies Maalem holds of sessions run outside it (admins only), and how far the copying is. */
  const kept = ref<KeptSession[]>([]);
  const keeping = ref<{ done: number; total: number }>();
  const wsKept = computed(() => kept.value.filter((k) => !k.maalemSession && (k.workspaceId ? k.workspaceId === workspace.value?.id : !!k.repoId && !!workspace.value?.repoIds.includes(k.repoId))));
  /** Copies them into Maalem; nothing is started. Settles once all the copies are made (`keeping` tells how far it is). */
  type Done = { failed: { id: string; error: string }[]; error?: string; command?: string };
  const copying = new Set<string>();
  async function copied(send: (ref: string) => void, ms: number): Promise<Done> {
    if (!connected.value) return { failed: [], error: t("recover.cut") };
    const ref = rpc.id("k");
    copying.add(ref);
    try {
      return await rpc.expect<Done>(ref, ms, { failed: [], error: t("folders.expired") }, () => send(ref));
    } finally {
      copying.delete(ref);
    }
  }
  async function recover(agent: string, items: { id: string; workspaceId?: string | undefined }[]): Promise<Done> {
    const failed: Done["failed"] = [];
    for (let i = 0; i < items.length; i += 500) {
      const r = await copied((ref) => send({ t: "history_keep", ref, agent, items: items.slice(i, i + 500).map((x) => ({ id: x.id, ...(x.workspaceId ? { workspaceId: x.workspaceId } : {}) })) }), 3_600_000);
      failed.push(...r.failed);
      if (r.error) return { failed, error: r.error };
    }
    if (externalSessions.value[agent]) loadHistory(agent);
    return { failed };
  }
  const forgetKept = (agent: string, ids: string[]) => send({ t: "history_unkeep", agent, ids });
  const restoreKept = (agent: string, id: string) => copied((ref) => send({ t: "history_restore", ref, agent, id }), 300_000);
  const openExternal = (agent: string, id: string, cursor?: string, all?: boolean) => {
    const ref = rpc.id("x");
    return rpc.expect<{ view?: ExternalConversation; error?: string }>(ref, 30_000, { error: t("folders.expired") }, () => send({ t: "history_open", ref, agent, id, ...(cursor ? { cursor } : {}), ...(all ? { all } : {}) }));
  };
  const folderChanges = (workspaceId: string, agent: string, external?: string) => {
    const ref = rpc.id("f");
    return rpc.expect<{ folders: FolderChanges[]; error?: string }>(ref, 60_000, { folders: [], error: t("folders.expired") }, () => send({ t: "folder_changes", ref, workspaceId, agent: agent || undefined, ...(external ? { external } : {}) }));
  };
  const folderDiff = (workspaceId: string, agent: string, external: string | undefined, folder: string, path: string, uncommitted = false) => {
    const ref = rpc.id("d");
    return rpc.expect<{ diff: string; content?: string; error?: string }>(ref, 30_000, { diff: "", error: t("folders.expired") }, () => send({ t: "folder_diff", ref, workspaceId, agent: agent || undefined, folder, path, ...(uncommitted ? { uncommitted } : {}), ...(external ? { external } : {}) }));
  };
  function loadHistory(agent: string = historyAgent.value) {
    if (!agent) return;
    externalSessions.value = { ...externalSessions.value, [agent]: { sessions: externalSessions.value[agent]?.sessions ?? [], loading: true } };
    send({ t: "history_list", agent }); // no connection: asked again when it is back, for each agent listed here
  }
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
  function prompt(text: string) {
    if (selectedId.value) send({ t: "prompt", session: selectedId.value, text });
  }
  /** The remote Web preview listens to the daemon's answers to its requests. */
  function listenWeb(on: (m: WebReply) => void) {
    webListeners.add(on);
    return () => webListeners.delete(on);
  }
  function decide(permissionId: string, optionId: string | null) {
    if (selectedId.value) send({ t: "permission", session: selectedId.value, id: permissionId, optionId });
  }
  function resume() {
    if (selectedId.value) send({ t: "resume", session: selectedId.value });
  }
  /** Sign the selected session's agent in again (admins), with one of the logins it offered. */
  function agentLogin(method: string) {
    if (selectedId.value) send({ t: "agent_login", session: selectedId.value, method });
  }
  /** Set while the title of this session is being edited in the session header. */
  const renaming = ref<string | null>(null);
  function renameSession(id: string, title: string) {
    send({ t: "session_rename", session: id, title });
  }
  function cancel() {
    if (selectedId.value) send({ t: "cancel", session: selectedId.value });
  }

  return { partial, older, loadEarlier, reviewScope, setReviewScope, reviewDiff, previewStates, agentPreview, previewOrigin, listenWeb, toolImages, loadToolImages, openHandoff, openAttention, notificationOpened, withHistory, kept, keeping, wsKept, recover, forgetKept, restoreKept, recentExternal, loadRecent, showExternal, openExternal, folderChanges, folderDiff, creating, createdId, removeSession, route, remoteName, isRemote, agentLogin, incompatible, workspacesLoaded, links, renaming, renameSession, wsLinks, linksOf, externalSessions, loadHistory, addLink, deleteLink, linkContext, checkAgent, cloneRepo, search, showUsage, wsRecipes, addRecipe, deleteRecipe, startReview, proposedComments, send, keepRacer, raceOf, showRace, wsChecks, checkResults, requireChecks, gateFor, runChecks, addCheck, deleteCheck, wsRules, addRule, deleteRule, queue, cancelQueued, moveQueued, attention, markSeen, settingSchema, settingsApp, settingsUser, settingsWs, setting, setSetting, showSettings, extensions, agents, openWorkspaceWindow, meta, quota, fetchQuota, setConfig, workspaces, workspace, wsRepos, wsSessions, wsTasks, showWorkspace, openWorkspace, createWorkspace, renameWorkspace, deleteWorkspace, addWorkspaceRepo, removeWorkspaceRepo, dirListing, listDirs, repoFiles, refreshRepo, loadRepoFile, repoFile, loadSessionFile, sessionFile, previews, containerLogs, apiSpecs, scanPreview, dockerLogs, dockerAction, loadApi, apiRequest, changedFiles, historyAgent, auth, unreachable, relay, relayLink, connectRelay, disconnectRelay, chooseDaemon, leaveDaemon, loginError, me, users, issued, login, logout, userName, isAdmin, teamAction, dismissIssued, delivery, inspectDelivery, setTaskOrder, deliver, handoffs, contracts, pendingHandoffs, decideHandoff, saveContract, sessionLabel, repos, tasks, view, showTask, addRepo, removeRepo, createTask, updateTask, deleteTask, setSessionTask, taskOf, connected, sessions, selectedId, selected, events, diffs, files, openPath, sessionComments, openComments, addComment, removeComment, setCommentStatus, sendReview, loadFiles, transcript, pendingTotal, loading, init, select, refreshDiff, createSession, prompt, decide, cancel, resume };
});
