import { describe, expect, it } from "bun:test";
import { EventEmitter } from "node:events";
import { quitToInstall } from "./quit-to-install.js";

/** Emits a cancellable event, as Electron does; true when a listener cancelled it. */
const cancelled = (on: EventEmitter, event: string) => {
  let yes = false;
  on.emit(event, { preventDefault: () => (yes = true) });
  return yes;
};

function setup(quitAndInstall: (updater: EventEmitter, app: EventEmitter) => void) {
  const log: string[] = [];
  const [app, page] = [new EventEmitter(), new EventEmitter()];
  const updater = Object.assign(new EventEmitter(), {
    quitAndInstall() {
      log.push("install");
      quitAndInstall(updater, app);
    },
  });
  const done = quitToInstall({ app, updater, pages: [page], stopDaemon: async () => void log.push("stop"), restartDaemon: async () => void log.push("restart") });
  return { log, app, page, done };
}

describe("quitting for the installer", () => {
  it("stops the daemon first, and no page can hold the windows back", async () => {
    const { log, page, app } = setup(() => {});
    await Bun.sleep(1);
    expect(log).toEqual(["stop", "install"]);
    expect(cancelled(page, "will-prevent-unload")).toBe(true);
    expect(cancelled(app, "before-quit")).toBe(false);
  });

  it("an installer that does not start leaves the app open with its daemon, although a quit was already queued", async () => {
    let quit = false;
    // the order of electron-updater's NsisUpdater: the quit is queued, then the failed start is reported
    const { log, app, page, done } = setup((u, a) => {
      setImmediate(() => (quit = !cancelled(a, "before-quit")));
      queueMicrotask(() => u.emit("error", new Error("spawn EPERM")));
    });
    await expect(done).rejects.toThrow("spawn EPERM");
    await Bun.sleep(5);
    expect(quit).toBe(false);
    expect(log).toEqual(["stop", "install", "restart"]);
    // afterwards the person can quit, and a page can ask to be kept, as before
    expect(cancelled(app, "before-quit")).toBe(false);
    expect(cancelled(page, "will-prevent-unload")).toBe(false);
  });

  it("does not swallow the person's next quit when the error came with no quit queued", async () => {
    const { app, done } = setup((u) => u.emit("error", new Error("refused")));
    await expect(done).rejects.toThrow("refused");
    await Bun.sleep(5);
    expect(cancelled(app, "before-quit")).toBe(false);
  });

  it("does the same when starting the installer throws", async () => {
    const { log, done } = setup(() => {
      throw new Error("no file");
    });
    await expect(done).rejects.toThrow("no file");
    expect(log).toEqual(["stop", "install", "restart"]);
  });
});
