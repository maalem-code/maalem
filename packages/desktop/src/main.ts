/**
 * Maalem desktop shell. A thin Electron window on a Maalem daemon: no Node in the page, no preload,
 * all the logic stays in the daemon (so the shell is the same for a local and a remote daemon).
 *
 *   MAALEM_URL=https://host:4317   open a remote daemon (sign in with your token on its login page)
 *   (default)                      start the local daemon with Bun, or attach to the one already running
 *   MAALEM_DATA, PORT, MAALEM_BUN  forwarded to / used for the local daemon
 *   MAALEM_DEBUG_PORT=9333         Chromium remote debugging on 127.0.0.1 (DevTools front-ends, scripts)
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { app, BrowserWindow, Menu, session, shell } from "electron";
import { DAEMON_STDIO, STDIN_CONTROL, stopDaemon } from "./daemon-process.js";
import { actionOf, type Failure, failurePage, NEWER_DATA_EXIT } from "./failure.js";
import { releasesPage, setupUpdates } from "./updater.js";
import { windowLook } from "./window-look.js";

const dataDir = process.env.MAALEM_DATA ?? path.join(os.homedir(), ".maalem");
// Packaged app: electron-builder puts the bundled daemon, the UI and a Bun binary in resources/ (see scripts/stage-desktop.ts).
// From the repository: the daemon runs from its sources.
const daemonEntry = app.isPackaged ? path.join(process.resourcesPath, "daemon", "daemon.js") : path.resolve(__dirname, "../../daemon/src/main.ts");
const bundledUi = app.isPackaged ? path.join(process.resourcesPath, "ui") : undefined;

if (process.env.MAALEM_DEBUG_PORT) app.commandLine.appendSwitch("remote-debugging-port", process.env.MAALEM_DEBUG_PORT);
// Refused: the app already runs (perhaps it is quitting) and has been told that it is wanted.
const firstInstance = app.requestSingleInstanceLock();
if (!firstInstance) app.quit();

let daemon: ChildProcess | undefined;
let stopping = false; // we asked the daemon to stop: its exit is expected
let quitting = false;
let wantedAgain = false; // opened again while it quits
let win: BrowserWindow | undefined;
let appBase: string | undefined;
let updates: ReturnType<typeof setupUpdates> | undefined;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address() as net.AddressInfo;
      s.close(() => resolve(port));
    });
  });
}

/** 200 or 401 on /api/config = something Maalem-shaped answers there. */
async function isMaalem(base: string): Promise<boolean> {
  try {
    const r = await fetch(`${base}/api/config`, { signal: AbortSignal.timeout(1500) });
    return r.status === 200 || r.status === 401;
  } catch {
    return false;
  }
}

function findBun(): string {
  const candidates = [process.env.MAALEM_BUN, path.join(process.resourcesPath ?? "", process.platform === "win32" ? "bun.exe" : "bun"), "/opt/homebrew/bin/bun", "/usr/local/bin/bun", path.join(os.homedir(), ".bun/bin/bun")];
  for (const c of candidates) if (c && existsSync(c)) return c;
  throw new Error("Bun not found. Install it (https://bun.sh) or set MAALEM_BUN to its path.");
}

/** A packaged app launched from the Dock/Finder gets a minimal PATH: add the usual places of `node` (the Claude adapter needs it), git, gh. */
function withToolPaths(current = ""): string {
  if (process.platform === "win32") return current;
  const extra = ["/opt/homebrew/bin", "/usr/local/bin", path.join(os.homedir(), ".bun/bin"), path.join(os.homedir(), ".local/bin")];
  return [...current.split(":").filter(Boolean), ...extra.filter((e) => !current.split(":").includes(e))].join(":");
}

class StartError extends Error {
  constructor(readonly failure: Failure) {
    super(failure.kind === "start" ? failure.reason : failure.kind);
  }
}

/** Takes the place of the app's window when there is no daemon to show. */
function showFailure(failure: Failure) {
  const before = BrowserWindow.getAllWindows();
  const w = new BrowserWindow({ width: 520, height: 270, useContentSize: true, resizable: false, maximizable: false, fullscreenable: false, title: "Maalem", backgroundColor: "#0a0a0a", webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, javascript: false } });
  win = w; // the updates' own boxes belong to it
  w.on("closed", () => { if (win === w) win = undefined; });
  w.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  w.webContents.on("will-navigate", (e, url) => {
    e.preventDefault();
    const action = actionOf(url);
    if (action === "update") void updates?.check(true);
    else if (action === "retry") relaunch();
    if (action === "retry" || action === "quit") app.quit();
  });
  void w.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(failurePage(failure, app.getLocale()))}`);
  // their pages have lost their daemon; `destroy`: one that holds back its closing would stay in front of the reason
  for (const b of before) b.destroy();
}

/** Local daemon: reuse the one on the wanted port, else start our own (and stop it on quit). */
async function localBase(wanted = Number(process.env.PORT ?? 4317)): Promise<string> {
  if (await isMaalem(`http://127.0.0.1:${wanted}`)) return `http://127.0.0.1:${wanted}`;
  const port = (await new Promise<boolean>((r) => net.connect(wanted, "127.0.0.1").once("connect", () => r(true)).once("error", () => r(false)))) ? await freePort() : wanted;
  if (!existsSync(daemonEntry)) throw new Error(`Daemon sources not found at ${daemonEntry}`);
  stopping = false;
  daemon = spawn(findBun(), [daemonEntry, STDIN_CONTROL], { env: { ...process.env, PORT: String(port), MAALEM_DATA: dataDir, MAALEM_VERSION: app.getVersion(), ...(bundledUi ? { MAALEM_UI: bundledUi } : {}), PATH: withToolPaths(process.env.PATH) }, stdio: [...DAEMON_STDIO] });
  // no process at all (Bun missing or not executable): there will be no exit either
  let failure = "";
  let code: number | null = null;
  daemon.once("error", (e) => {
    failure = e.message;
    if (daemon?.pid === undefined) daemon = undefined;
  });
  daemon.once("exit", (c) => {
    daemon = undefined;
    code = c;
    if (!stopping && !quitting && win) showFailure({ kind: "stopped", code: c });
  });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    if (!daemon) throw new StartError(code === NEWER_DATA_EXIT ? { kind: "newer-data", version: app.getVersion() } : { kind: "start", reason: failure || `exit code ${code}` });
    if (await isMaalem(base)) return base;
    await sleep(150);
  }
  throw new Error("The daemon did not start in time.");
}

/** Stops the daemon if this app started it (one we attached to belongs to someone else) and waits until it is gone. */
async function stopLocalDaemon(): Promise<void> {
  if (!daemon) return;
  stopping = true;
  if ((await stopDaemon(daemon)) === "killed") console.error("maalem: the daemon did not stop cleanly; its sessions may not come back by themselves");
}

/** After a stop that led nowhere (an update that failed to install): the open window finds its daemon again on the same port. */
async function restartLocalDaemon(): Promise<void> {
  if (daemon || !stopping || !appBase || quitting) return;
  const base = await localBase(Number(new URL(appBase).port));
  await signInLocally(base);
  if (base === appBase) return;
  appBase = base;
  void win?.loadURL(base);
}

/** The owner's token (written by the daemon at first start) becomes the session cookie: no token in a URL. */
async function signInLocally(base: string) {
  const file = path.join(dataDir, "owner.token");
  if (!existsSync(file)) return; // rotated or revoked: the login page will ask for a token
  await session.defaultSession.cookies.set({ url: base, name: `maalem_token_${new URL(base).port}`, value: readFileSync(file, "utf8").trim(), httpOnly: true, sameSite: "strict", expirationDate: Date.now() / 1000 + 30 * 86400 });
}

async function createWindow(base: string) {
  const html = await fetch(base, { signal: AbortSignal.timeout(3000) }).then((r) => r.text(), () => "");
  const look: Electron.BrowserWindowConstructorOptions = {
    width: 1400,
    height: 900,
    title: "Maalem",
    backgroundColor: "#0a0a0a",
    ...windowLook(process.platform, html),
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  };
  const origin = () => new URL(appBase ?? base).origin; // a restarted daemon may have moved to another port
  win = new BrowserWindow(look);
  // Links leave the app (system browser); the window never navigates away from the daemon.
  // Same rules for every window of the app: its own pages may open a window (one per workspace), anything else goes to the system browser.
  const harden = (wc: Electron.WebContents) => {
    wc.setWindowOpenHandler(({ url }) => {
      if (new URL(url).origin === origin()) return { action: "allow", overrideBrowserWindowOptions: look };
      if (/^https?:/.test(url)) void shell.openExternal(url);
      return { action: "deny" };
    });
    wc.on("will-navigate", (e, url) => {
      if (new URL(url).origin !== origin()) {
        e.preventDefault();
        if (/^https?:/.test(url) && !actionOf(url)) void shell.openExternal(url); // an order of `showFailure`'s page is not a page to open
      }
    });
  };
  harden(win.webContents);
  app.on("web-contents-created", (_e, wc) => wc !== win?.webContents && wc.getType() === "window" && harden(wc));
  session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  const own = win;
  win.on("closed", () => { if (win === own) win = undefined; });
  // Windows logs off or shuts down without `will-quit`: ask at least, the system decides how long the daemon has
  win.on("session-end", () => void stopLocalDaemon());
  void win.loadURL(base);
}

function menu() {
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      ...(process.platform === "darwin" ? [{ role: "appMenu" as const }] : []),
      { role: "fileMenu" },
      { role: "editMenu" },
      { label: "View", submenu: [{ role: "reload" }, { role: "forceReload" }, { role: "toggleDevTools" }, { type: "separator" }, { role: "resetZoom" }, { role: "zoomIn" }, { role: "zoomOut" }, { type: "separator" }, { role: "togglefullscreen" }] },
      { role: "windowMenu" },
      { label: "Aide", submenu: [{ label: "Rechercher les mises à jour…", click: () => void updates?.check(true) }, { label: "Notes de version", click: () => void shell.openExternal(releasesPage()) }] },
    ]),
  );
}

app.whenReady().then(async () => {
  // "ready" still comes after that quit on Linux: a daemon started here would outlive this process, and nothing would ever stop it
  if (!firstInstance) return;
  menu();
  try {
    const remote = process.env.MAALEM_URL;
    const base = remote ? remote.replace(/\/+$/, "") : await localBase();
    if (!remote) await signInLocally(base);
    appBase = base;
    await createWindow(base);
  } catch (e) {
    console.error("maalem: startup failed:", e);
    showFailure(e instanceof StartError ? e.failure : { kind: "start", reason: e instanceof Error ? e.message : String(e) });
  }
  // also without a daemon: a new version may be what is missing
  updates = setupUpdates({ base: () => appBase, window: () => win, stopDaemon: stopLocalDaemon, restartDaemon: restartLocalDaemon });
});
/** Starts the app over once this process has ended. */
function relaunch() {
  const image = process.env.APPIMAGE;
  if (!image) return app.relaunch();
  // `app.relaunch` would start the program inside the AppImage's mount, which goes away with this process, and Electron's helper may not mount again
  app.once("quit", () => {
    app.releaseSingleInstanceLock();
    spawn(image, process.argv.slice(1), { detached: true, stdio: "ignore" }).unref();
  });
}

app.on("second-instance", () => {
  wantedAgain = quitting;
  if (win?.isMinimized()) win.restore();
  win?.focus();
});
// macOS: the Dock, Finder and `open` come here instead, whether or not the app is quitting
app.on("activate", () => (wantedAgain = quitting));
app.on("window-all-closed", () => app.quit());
// Quitting waits for our daemon: it has to suspend its sessions, and the next start must not find it still answering.
app.on("will-quit", (e) => {
  quitting = true;
  if (!daemon) return;
  e.preventDefault();
  const startOver = () => {
    relaunch();
    app.quit();
  };
  void stopLocalDaemon().finally(() => {
    // opened again meanwhile, with no window left to show
    if (!wantedAgain) app.quit();
    else if (!updates?.installAndReopen(startOver)) startOver();
  });
});
