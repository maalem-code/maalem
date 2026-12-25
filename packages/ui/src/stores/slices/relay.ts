import type { ClientMessage, RelayDaemonInfo, RelayLinkStatus, RelayUserInfo } from "@maalem/protocol";
import { ref } from "vue";
import { isMobile } from "@/lib/mobile";

const KEY = "maalem.relayDaemon";

/**
 * The page's side of the hosted service. Two things share the name: when this page is *served by* the service
 * (`relay`: the signed-in person and their daemons, one of which the page then reaches over WebRTC) and this daemon's own
 * link to a service (`relayLink`, admins only). Choosing a daemon opens a socket, so the store does that.
 */
export function createRelay(d: { send: (m: ClientMessage) => void; fetch?: typeof fetch; storage?: Pick<Storage, "getItem" | "setItem" | "removeItem">; redirect?: (url: string) => void }) {
  const { send } = d;
  const doFetch = d.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  // the page's storage, looked up when used: a test (or a server) without one must still be able to create the slice
  // A tab keeps its own daemon. A phone also remembers the last one: its app is often closed to free memory, and must come back where it was.
  const storage = d.storage ?? {
    getItem: (k: string) => sessionStorage.getItem(k) ?? (isMobile.value ? localStorage.getItem(k) : null),
    setItem: (k: string, v: string) => (sessionStorage.setItem(k, v), localStorage.setItem(k, v)),
    removeItem: (k: string) => (sessionStorage.removeItem(k), localStorage.removeItem(k)),
  };
  const redirect = d.redirect ?? ((url: string) => void (location.href = url));
  const relay = ref<{ user: RelayUserInfo; daemons: RelayDaemonInfo[] }>();
  const relayLink = ref<RelayLinkStatus>({ state: "off" });
  /** The daemon this page reaches through the service, if any. */
  let daemon: string | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  const connectRelay = (url: string) => send({ t: "relay_connect", url });
  const disconnectRelay = () => send({ t: "relay_disconnect" });
  /** The list of the person's daemons; a 401 means the service's cookie expired: sign in with GitHub again. */
  async function refreshDaemons() {
    const r = await doFetch("/api/daemons").catch(() => undefined);
    if (r?.status === 401) return redirect("/auth/github");
    if (r?.ok && relay.value) relay.value.daemons = ((await r.json()) as { daemons: RelayDaemonInfo[] }).daemons;
  }
  /** Signed in at the service: load the daemons and poll them while `listing()` says the page shows the list. Returns the one chosen before a reload, if still there. */
  async function init(user: RelayUserInfo, listing: () => boolean): Promise<string | undefined> {
    relay.value = { user, daemons: [] };
    await refreshDaemons();
    timer ??= setInterval(() => listing() && void refreshDaemons(), 5000);
    const again = storage.getItem(KEY);
    return again && relay.value.daemons.some((x) => x.id === again) ? again : undefined;
  }
  const choose = (id: string) => {
    daemon = id;
    storage.setItem(KEY, id);
  };
  const leave = () => {
    daemon = undefined;
    storage.removeItem(KEY);
  };
  return { relay, relayLink, connectRelay, disconnectRelay, refreshDaemons, init, choose, leave, chosen: () => daemon };
}
