import { describe, expect, test, vi } from "vitest";
import { adoptDaemonUi, releasePin, PIN_CACHE, type AdoptEnv, type DaemonFile } from "./uiadopt";

class FakeCache {
  items = new Map<string, Response>();
  async put(k: string, r: Response) { this.items.set(k, r); }
  async match(k: string) { return this.items.get(k); }
  async delete(k: string) { return this.items.delete(k); }
}
const clock = { t: 1_000_000 };
function env() {
  const stores = new Map<string, FakeCache>();
  const store = new Map<string, string>();
  const e = {
    caches: {
      open: async (n: string) => (stores.has(n) || stores.set(n, new FakeCache()), stores.get(n)!),
      keys: async () => [...stores.keys()],
      delete: async (n: string) => stores.delete(n),
    },
    worker: vi.fn(async () => {}),
    reload: vi.fn(),
    now: () => clock.t,
    storage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) },
  };
  return { e: e as unknown as AdoptEnv & typeof e, stores };
}
const enc = (s: string) => new TextEncoder().encode(s);
const html = (main: string) => `<html><head><script type="module" src="/assets/${main}.js"></script><link rel="stylesheet" href="/assets/${main}.css"></head></html>`;
const daemon = (main: string, missing: string[] = []) => async (p: string): Promise<DaemonFile | undefined> =>
  missing.includes(p) ? undefined : p === "/" ? { mime: "text/html", data: enc(html(main)) } : { mime: "text/plain", data: enc(`file ${p}`) };

describe("adoptDaemonUi", () => {
  test("the same build changes nothing", async () => {
    const { e } = env();
    expect(await adoptDaemonUi({ mine: "/assets/new.js", fetchFile: daemon("new"), env: e })).toBe("same");
    expect(e.reload).not.toHaveBeenCalled();
  });
  test("a dev server (no hashed script) is left alone", async () => expect(await adoptDaemonUi({ mine: undefined, fetchFile: daemon("x"), env: env().e })).toBe("same"));
  test("another build is cached with its start files, pinned, and the page reloads", async () => {
    const { e, stores } = env();
    expect(await adoptDaemonUi({ mine: "/assets/old.js", fetchFile: daemon("new"), env: e })).toBe("adopted");
    const cache = stores.get("maalem-ui/assets/new.js")!;
    expect([...cache.items.keys()].sort()).toEqual(["/", "/assets/new.css", "/assets/new.js"]);
    expect(await (await stores.get(PIN_CACHE)!.match("/pin"))!.json()).toEqual({ build: "/assets/new.js", cache: "maalem-ui/assets/new.js" });
    expect(e.worker).toHaveBeenCalledOnce();
    expect(e.reload).toHaveBeenCalledOnce();
  });
  test("an older build's files are dropped", async () => {
    const { e, stores } = env();
    await adoptDaemonUi({ mine: "/assets/a.js", fetchFile: daemon("b"), env: e });
    clock.t += 6 * 60_000;
    await adoptDaemonUi({ mine: "/assets/b.js", fetchFile: daemon("c"), env: e });
    expect([...stores.keys()].sort()).toEqual(["maalem-ui-pin", "maalem-ui/assets/c.js"]);
  });
  test("a daemon that cannot give its build (older) is reported", async () => expect(await adoptDaemonUi({ mine: "/assets/old.js", fetchFile: async () => undefined, env: env().e })).toBe("unsupported"));
  test("a missing start file fails without pinning or reloading", async () => {
    const { e, stores } = env();
    expect(await adoptDaemonUi({ mine: "/assets/old.js", fetchFile: daemon("new", ["/assets/new.css"]), env: e })).toBe("failed");
    expect(stores.has(PIN_CACHE)).toBe(false);
    expect(e.reload).not.toHaveBeenCalled();
  });
  test("a build tried a moment ago is not tried again, so a worker that does not serve it cannot loop", async () => {
    const { e } = env();
    await adoptDaemonUi({ mine: "/assets/old.js", fetchFile: daemon("new"), env: e });
    clock.t += 60_000;
    expect(await adoptDaemonUi({ mine: "/assets/old.js", fetchFile: daemon("new"), env: e })).toBe("failed");
    expect(e.reload).toHaveBeenCalledOnce();
  });
  test("after a hard reload (the worker was bypassed) a later check adopts again, from the files already kept", async () => {
    const { e } = env();
    await adoptDaemonUi({ mine: "/assets/old.js", fetchFile: daemon("new"), env: e });
    clock.t += 6 * 60_000;
    const fetchFile = vi.fn(daemon("new"));
    expect(await adoptDaemonUi({ mine: "/assets/old.js", fetchFile, env: e })).toBe("adopted");
    expect(fetchFile).toHaveBeenCalledTimes(1); // only index.html, to learn the daemon's build
    expect(e.reload).toHaveBeenCalledTimes(2);
  });
  test("a failing worker registration leaves the page as it is", async () => {
    const { e } = env();
    e.worker.mockRejectedValueOnce(new Error("no service worker"));
    expect(await adoptDaemonUi({ mine: "/assets/old.js", fetchFile: daemon("new"), env: e })).toBe("failed");
    expect(e.reload).not.toHaveBeenCalled();
  });
});

test("releasePin drops the pin and reloads only when there was one", async () => {
  const { e } = env();
  expect(await releasePin(e)).toBe(false);
  await adoptDaemonUi({ mine: "/assets/old.js", fetchFile: daemon("new"), env: e });
  e.reload.mockClear();
  expect(await releasePin(e)).toBe(true);
  expect(e.reload).toHaveBeenCalledOnce();
  expect(await releasePin(e)).toBe(false);
});

test("a daemon that gave its build and then stops answering keeps the page as it is", async () => {
  const { e } = env();
  await adoptDaemonUi({ mine: "/assets/old.js", daemon: "mac", fetchFile: daemon("new"), env: e });
  e.reload.mockClear();
  expect(await adoptDaemonUi({ mine: "/assets/new.js", daemon: "mac", fetchFile: async () => undefined, env: e })).toBe("unsupported");
  expect(await releasePin(e, "mac")).toBe(false);
  expect(e.reload).not.toHaveBeenCalled();
  expect(await releasePin(e, "old-daemon")).toBe(true);
});

test("a second daemon with the same build is remembered too", async () => {
  const { e } = env();
  await adoptDaemonUi({ mine: "/assets/old.js", daemon: "mac", fetchFile: daemon("new"), env: e });
  await adoptDaemonUi({ mine: "/assets/new.js", daemon: "xenux", fetchFile: daemon("new"), env: e });
  expect(await releasePin(e, "xenux")).toBe(false);
});
