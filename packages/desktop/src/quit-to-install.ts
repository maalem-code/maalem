/** Leaving the app for the installer of an update, or staying when that fails. No Electron here: the glue is in updater.ts. */

import type { EventEmitter } from "node:events";

const prevent = (e: { preventDefault(): void }) => e.preventDefault();

/** Success ends the process, so this only ever rejects: the app is then still open, with its daemon back. */
export async function quitToInstall(o: {
  app: EventEmitter;
  updater: { once(event: "error", listener: (e: Error) => void): unknown; quitAndInstall(): void };
  /** The web contents of every open window. */
  pages: EventEmitter[];
  stopDaemon: () => Promise<void>;
  restartDaemon: () => Promise<void>;
}): Promise<never> {
  // The installer starts before the app quits, and on Windows it kills what still runs from the install folder: the daemon stops first.
  await o.stopDaemon();
  // The person has agreed to restart. A previewed page with a `beforeunload` guard would silently keep the window, and an app without daemon.
  for (const p of o.pages) p.on("will-prevent-unload", prevent); // here "prevent" means: unload anyway
  try {
    return await new Promise<never>((_, reject) => {
      o.updater.once("error", (e: Error) => {
        // Windows: electron-updater has already queued `app.quit()` when it learns that the installer did not start
        o.app.once("before-quit", prevent);
        setImmediate(() => o.app.off("before-quit", prevent));
        reject(e);
      });
      o.updater.quitAndInstall();
    });
  } catch (e) {
    for (const p of o.pages) p.off("will-prevent-unload", prevent);
    await o.restartDaemon().catch((err) => console.error("maalem: the daemon did not restart:", err));
    throw e;
  }
}
