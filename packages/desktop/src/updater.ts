/**
 * Updates of the desktop app, from the releases published on GitHub.
 * The check is ours (GitHub's releases API + updatecheck.ts); the download and install, when the installation
 * can replace itself, are electron-updater's. Whether to check at all is the daemon's application setting
 * `update.autoCheck` (and `update.prerelease`), read through the daemon the window is open on.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { app, BrowserWindow, dialog, net, session, shell } from "electron";
import { autoUpdater } from "electron-updater";
import { type Available, newestRelease, updateMode } from "./updatecheck.js";

const REPO = "maalem-code/maalem";
const EVERY = 6 * 60 * 60 * 1000;

/** True for builds that were code-signed (set by the release workflow when it has signing secrets). */
function isSigned(): boolean {
  try {
    return JSON.parse(readFileSync(path.join(app.getAppPath(), "package.json"), "utf8")).maalemSigned === true;
  } catch {
    return false;
  }
}

export function setupUpdates(opts: { base: () => string | undefined; window: () => BrowserWindow | undefined }) {
  const mode = updateMode({ packaged: app.isPackaged, platform: process.platform, appImage: !!process.env.APPIMAGE, signed: isSigned() });
  let busy = false;
  let offered = ""; // the version already proposed: automatic checks do not nag

  async function prefs(): Promise<{ autoCheck: boolean; prerelease: boolean }> {
    const base = opts.base();
    if (!base) return { autoCheck: true, prerelease: false };
    try {
      const r = await session.defaultSession.fetch(`${base}/api/settings/application`);
      const values = ((await r.json()) as { values?: Record<string, unknown> }).values ?? {};
      return { autoCheck: values["update.autoCheck"] !== false, prerelease: values["update.prerelease"] === true };
    } catch {
      return { autoCheck: true, prerelease: false };
    }
  }

  const box = (o: Electron.MessageBoxOptions) => {
    const w = opts.window();
    return w ? dialog.showMessageBox(w, o) : dialog.showMessageBox(o);
  };

  async function install(a: Available, allowPrerelease: boolean) {
    try {
      autoUpdater.autoDownload = false;
      autoUpdater.allowPrerelease = allowPrerelease;
      autoUpdater.on("download-progress", (p) => opts.window()?.setProgressBar(p.percent / 100));
      await autoUpdater.checkForUpdates();
      await autoUpdater.downloadUpdate();
      opts.window()?.setProgressBar(-1);
      const done = await box({ type: "info", message: `Maalem ${a.version} est prête`, detail: "Redémarrer maintenant pour l'installer ?", buttons: ["Redémarrer", "Plus tard"], defaultId: 0, cancelId: 1 });
      if (done.response === 0) autoUpdater.quitAndInstall();
      else autoUpdater.autoInstallOnAppQuit = true;
    } catch (e) {
      opts.window()?.setProgressBar(-1);
      const r = await box({ type: "error", message: "La mise à jour automatique a échoué", detail: `${e instanceof Error ? e.message : e}\n\nVous pouvez la télécharger à la main.`, buttons: ["Ouvrir la page de la version", "Fermer"], defaultId: 0, cancelId: 1 });
      if (r.response === 0) void shell.openExternal(a.url);
    }
  }

  /** `manual`: asked from the menu, so answer even when there is nothing new. */
  async function check(manual: boolean) {
    if (busy) return;
    if (mode === "off") {
      if (manual) await box({ type: "info", message: "Les mises à jour ne s'appliquent qu'à l'application installée.", buttons: ["OK"] });
      return;
    }
    const p = await prefs();
    if (!manual && !p.autoCheck) return;
    busy = true;
    try {
      const res = await net.fetch(`https://api.github.com/repos/${REPO}/releases?per_page=20`, { headers: { accept: "application/vnd.github+json", "user-agent": "maalem-desktop" } });
      if (!res.ok) throw new Error(`GitHub a répondu ${res.status}`);
      const found = newestRelease((await res.json()) as never, app.getVersion(), p.prerelease);
      if (!found) {
        if (manual) await box({ type: "info", message: "Maalem est à jour", detail: `Version ${app.getVersion()}.`, buttons: ["OK"] });
        return;
      }
      if (!manual && offered === found.version) return;
      offered = found.version;
      if (mode === "auto") {
        const r = await box({ type: "info", message: `Maalem ${found.version} est disponible`, detail: `Vous avez la version ${app.getVersion()}.\n\n${found.notes}`, buttons: ["Télécharger et installer", "Voir les notes", "Plus tard"], defaultId: 0, cancelId: 2 });
        if (r.response === 0) await install(found, p.prerelease);
        else if (r.response === 1) void shell.openExternal(found.url);
      } else {
        const r = await box({ type: "info", message: `Maalem ${found.version} est disponible`, detail: `Vous avez la version ${app.getVersion()}.\n\nCette installation ne peut pas se mettre à jour toute seule : téléchargez la nouvelle version.\n\n${found.notes}`, buttons: ["Ouvrir la page de téléchargement", "Plus tard"], defaultId: 0, cancelId: 1 });
        if (r.response === 0) void shell.openExternal(found.url);
      }
    } catch (e) {
      if (manual) await box({ type: "error", message: "Impossible de vérifier les mises à jour", detail: e instanceof Error ? e.message : String(e), buttons: ["OK"] });
    } finally {
      busy = false;
    }
  }

  if (mode !== "off") {
    setTimeout(() => void check(false), 15_000);
    setInterval(() => void check(false), EVERY).unref();
  }
  return { check, mode };
}
