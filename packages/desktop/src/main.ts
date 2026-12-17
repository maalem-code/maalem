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
import { app, BrowserWindow, dialog, Menu, session, shell } from "electron";
import { setupUpdates } from "./updater.js";

const COOKIE = "maalem_token";
const dataDir = process.env.MAALEM_DATA ?? path.join(os.homedir(), ".maalem");
// Packaged app: electron-builder puts the bundled daemon, the UI and a Bun binary in resources/ (see scripts/stage-desktop.ts).
// From the repository: the daemon runs from its sources.
const daemonEntry = app.isPackaged ? path.join(process.resourcesPath, "daemon", "daemon.js") : path.resolve(__dirname, "../../daemon/src/main.ts");
const bundledUi = app.isPackaged ? path.join(process.resourcesPath, "ui") : undefined;

if (process.env.MAALEM_DEBUG_PORT) app.commandLine.appendSwitch("remote-debugging-port", process.env.MAALEM_DEBUG_PORT);
if (!app.requestSingleInstanceLock()) app.quit();

let daemon: ChildProcess | undefined;
let win: BrowserWindow | undefined;
let appBase: string | undefined;
const updates = { check: (_manual: boolean): Promise<void> | void => {} };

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

/** Local daemon: reuse the one on the default port, else start our own (and stop it on quit). */
async function localBase(): Promise<string> {
  const wanted = Number(process.env.PORT ?? 4317);
  if (await isMaalem(`http://127.0.0.1:${wanted}`)) return `http://127.0.0.1:${wanted}`;
  const port = (await new Promise<boolean>((r) => net.connect(wanted, "127.0.0.1").once("connect", () => r(true)).once("error", () => r(false)))) ? await freePort() : wanted;
  if (!existsSync(daemonEntry)) throw new Error(`Daemon sources not found at ${daemonEntry}`);
  daemon = spawn(findBun(), [daemonEntry], { env: { ...process.env, PORT: String(port), MAALEM_DATA: dataDir, ...(bundledUi ? { MAALEM_UI: bundledUi } : {}), PATH: withToolPaths(process.env.PATH) }, stdio: ["ignore", "inherit", "inherit"] });
  daemon.once("exit", (code) => {
    daemon = undefined;
    if (!app.isReady() || !win) return;
    dialog.showErrorBox("Maalem", `The daemon stopped (exit code ${code}).`);
    app.quit();
  });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    if (await isMaalem(base)) return base;
    await sleep(150);
  }
  throw new Error("The daemon did not start in time.");
}

/** The owner's token (written by the daemon at first start) becomes the session cookie: no token in a URL. */
async function signInLocally(base: string) {
  const file = path.join(dataDir, "owner.token");
  if (!existsSync(file)) return; // rotated or revoked: the login page will ask for a token
  await session.defaultSession.cookies.set({ url: base, name: COOKIE, value: readFileSync(file, "utf8").trim(), httpOnly: true, sameSite: "strict", expirationDate: Date.now() / 1000 + 30 * 86400 });
}

function createWindow(base: string) {
  const origin = new URL(base).origin;
  win = new BrowserWindow({
    width: 1400,
    height: 900,
    title: "Maalem",
    backgroundColor: "#0a0a0a",
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  // Links leave the app (system browser); the window never navigates away from the daemon.
  // Same rules for every window of the app: its own pages may open a window (one per workspace), anything else goes to the system browser.
  const harden = (wc: Electron.WebContents) => {
    wc.setWindowOpenHandler(({ url }) => {
      if (new URL(url).origin === origin) return { action: "allow", overrideBrowserWindowOptions: { width: 1400, height: 900, title: "Maalem", backgroundColor: "#0a0a0a", webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } } };
      if (/^https?:/.test(url)) void shell.openExternal(url);
      return { action: "deny" };
    });
    wc.on("will-navigate", (e, url) => {
      if (new URL(url).origin !== origin) {
        e.preventDefault();
        if (/^https?:/.test(url)) void shell.openExternal(url);
      }
    });
  };
  harden(win.webContents);
  app.on("web-contents-created", (_e, wc) => wc !== win?.webContents && wc.getType() === "window" && harden(wc));
  session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  win.on("closed", () => (win = undefined));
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
      { label: "Aide", submenu: [{ label: "Rechercher les mises à jour…", click: () => void updates.check(true) }, { label: "Notes de version", click: () => void shell.openExternal("https://github.com/maalem-code/maalem/releases") }] },
    ]),
  );
}

app.whenReady().then(async () => {
  menu();
  try {
    const remote = process.env.MAALEM_URL;
    const base = remote ? remote.replace(/\/+$/, "") : await localBase();
    if (!remote) await signInLocally(base);
    appBase = base;
    createWindow(base);
    updates.check = setupUpdates({ base: () => appBase, window: () => win }).check;
  } catch (e) {
    console.error("maalem: startup failed:", e);
    dialog.showErrorBox("Maalem", e instanceof Error ? e.message : String(e));
    app.quit();
  }
});
app.on("second-instance", () => win && (win.isMinimized() && win.restore(), win.focus()));
app.on("window-all-closed", () => app.quit());
// Only a daemon we started is stopped; SIGINT lets it suspend its sessions cleanly.
app.on("will-quit", () => daemon?.kill("SIGINT"));
