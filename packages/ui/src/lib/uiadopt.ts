import { mainScript, startFiles } from "./uihost";

/** A file of the daemon's UI build, as the daemon sends it. */
export interface DaemonFile { mime: string; data: Uint8Array }

/** The browser pieces this needs, handed in so a test can fake them. */
export interface AdoptEnv {
  caches: Pick<CacheStorage, "open" | "keys" | "delete">;
  /** Registers the service worker that serves the adopted build, and resolves once it controls pages. */
  worker: () => Promise<void>;
  reload: () => void;
  storage: Pick<Storage, "getItem" | "setItem">;
  /** The clock, for the "tried recently" rule (tests hand in their own). */
  now?: () => number;
}

/** A build adopted this recently that the page still does not run means the worker is not serving it (a hard reload bypasses workers): do not reload again. */
const RETRY_AFTER_MS = 5 * 60_000;

export const PIN_CACHE = "maalem-ui-pin";
const buildCache = (build: string) => `maalem-ui${build}`;

export type Adoption = "same" | "adopted" | "unsupported" | "failed";

/**
 * A page that came through the hosted service is the service's build of the interface, which may not be the daemon's. This asks the daemon
 * for its own build over the page's channel, keeps the files the build needs at start in the Cache Storage, pins it for the service worker
 * (`public/ui-sw.js`), and reloads: the page then runs the interface that matches the daemon. A build is tried once per tab session, so a
 * worker that does not serve it cannot cause a reload loop. Anything that goes wrong leaves the page as it is.
 */
export async function adoptDaemonUi(o: { mine: string | undefined; daemon?: string; fetchFile: (path: string) => Promise<DaemonFile | undefined>; env: AdoptEnv }): Promise<Adoption> {
  if (!o.mine) return "same"; // a dev server: no hashed script to compare
  const index = await o.fetchFile("/");
  if (!index) return "unsupported";
  const html = new TextDecoder().decode(index.data);
  const theirs = mainScript(html);
  if (theirs) await rememberDaemon(o.env, theirs, o.daemon);
  if (!theirs || theirs === o.mine) return "same";
  const now = (o.env.now ?? Date.now)();
  const [triedBuild, triedAt] = (o.env.storage.getItem("maalem.adopted") ?? "").split("@");
  if (triedBuild === theirs && now - Number(triedAt) < RETRY_AFTER_MS) return "failed";
  try {
    const have = await o.env.caches.open(buildCache(theirs));
    // already kept (a hard reload skipped the worker, the page came from the network): only the reload is missing
    if (!(await have.match("/"))) {
      const files = await Promise.all(startFiles(html).map(async (p) => [p, await o.fetchFile(p)] as const));
      if (files.some(([, f]) => !f)) return "failed";
      await have.put("/", new Response(index.data as BodyInit, { headers: { "content-type": index.mime } }));
      for (const [p, f] of files) await have.put(p, new Response(f!.data as BodyInit, { headers: { "content-type": f!.mime } }));
    }
    await (await o.env.caches.open(PIN_CACHE)).put("/pin", new Response(JSON.stringify({ build: theirs, cache: buildCache(theirs), ...(o.daemon ? { daemons: [o.daemon] } : {}) })));
    for (const k of await o.env.caches.keys()) if (k.startsWith("maalem-ui/") && k !== buildCache(theirs)) await o.env.caches.delete(k);
    await o.env.worker();
    o.env.storage.setItem("maalem.adopted", `${theirs}@${now}`);
    o.env.reload();
    return "adopted";
  } catch (e) {
    console.warn("maalem: could not adopt the daemon's interface", e);
    return "failed";
  }
}

interface Pin { build: string; cache: string; daemons?: string[] }

async function readPin(env: Pick<AdoptEnv, "caches">) {
  const cache = await env.caches.open(PIN_CACHE);
  return { cache, pin: (await (await cache.match("/pin"))?.clone().json()) as Pin | undefined };
}

/** Which daemons have given the pinned build: one of them not answering later is a bad connection, not an old daemon. */
async function rememberDaemon(env: AdoptEnv, build: string, daemon: string | undefined) {
  if (!daemon) return;
  const { cache, pin } = await readPin(env);
  if (pin?.build !== build || pin.daemons?.includes(daemon)) return;
  await cache.put("/pin", new Response(JSON.stringify({ ...pin, daemons: [...(pin.daemons ?? []), daemon] })));
}

/**
 * This daemon did not give its build. If it never has (an older daemon, after a newer one), drop the pin so the service's own
 * interface is used again; true then. A daemon that did give it is only slow or out of reach: reloading would lose the page.
 */
export async function releasePin(env: Pick<AdoptEnv, "caches" | "reload">, daemon?: string): Promise<boolean> {
  const { cache, pin } = await readPin(env);
  if (!pin || (daemon && pin.daemons?.includes(daemon))) return false;
  await cache.delete("/pin");
  env.reload();
  return true;
}
