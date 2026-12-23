/**
 * How this page reaches its daemon, as the status bar tells it: nothing for the machine's own daemon, otherwise through the
 * local network, through the Internet, or through a relay. Pure functions; the store gathers the facts (the address, and for a
 * daemon reached through the hosted service the path WebRTC chose).
 */

export type RouteKind = "local" | "lan" | "internet" | "relay";
/** What carries the traffic: the page's own HTTP(S) connection, a direct WebRTC path, a TURN relay, or frames relayed by the hosted service. */
export type RouteVia = "http" | "direct" | "turn" | "frames";
export interface Route {
  kind: RouteKind;
  via: RouteVia;
  /** Whether the traffic is encrypted on the way (HTTPS, or WebRTC which always is). */
  secure: boolean;
  /** For a WebRTC path: the kind of candidate each end uses (host, srflx, prflx, relay) and the transport, to see why no direct path opened. */
  candidates?: { local: string; remote: string; protocol?: string };
}

const v4 = (h: string) => {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  return m ? m.slice(1).map(Number) : undefined;
};

/** What an address says about the distance: loopback is this machine, private ranges and local names are a LAN, everything else the Internet. */
export function hostKind(hostname: string): Exclude<RouteKind, "relay"> {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (h === "localhost" || h.endsWith(".localhost") || h === "::1") return "local";
  const ip = v4(h);
  if (ip) {
    const [a, b] = ip as [number, number, number, number];
    if (a === 127) return "local";
    if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127)) return "lan";
    return "internet";
  }
  if (h.includes(":")) return /^(f[cd][0-9a-f]{2}|fe[89ab][0-9a-f]):/.test(h) ? "lan" : "internet"; // unique local and link-local IPv6
  if (!h.includes(".") || /\.(local|lan|home\.arpa|internal|shared|localdomain)$/.test(h)) return "lan";
  return "internet";
}

/** The route of a page served by the daemon itself, from the address bar. */
export function routeOfAddress(loc: { hostname: string; protocol: string }): Route {
  return { kind: hostKind(loc.hostname), via: "http", secure: loc.protocol === "https:" };
}

export interface IceStat {
  type: string;
  id?: string;
  state?: string;
  nominated?: boolean;
  selected?: boolean;
  selectedCandidatePairId?: string;
  localCandidateId?: string;
  remoteCandidateId?: string;
  candidateType?: string;
  protocol?: string;
}

/** The path a WebRTC connection ended up on, from `RTCPeerConnection.getStats()`: host to host is one LAN, a TURN candidate is a relay, anything else crosses the Internet. */
export function routeFromStats(stats: Iterable<IceStat>): Route | undefined {
  const all = [...stats];
  const byId = new Map(all.map((s) => [s.id, s]));
  const chosen = byId.get(all.find((s) => s.type === "transport" && s.selectedCandidatePairId)?.selectedCandidatePairId);
  const pair = chosen ?? all.find((s) => s.type === "candidate-pair" && (s.selected || (s.nominated && s.state === "succeeded")));
  if (!pair) return undefined;
  const local = byId.get(pair.localCandidateId)?.candidateType;
  const remote = byId.get(pair.remoteCandidateId)?.candidateType;
  if (!local || !remote) return undefined;
  const protocol = byId.get(pair.localCandidateId)?.protocol;
  const candidates = { local, remote, ...(protocol ? { protocol } : {}) };
  if (local === "relay" || remote === "relay") return { kind: "relay", via: "turn", secure: true, candidates };
  if (local === "host" && remote === "host") return { kind: "lan", via: "direct", secure: true, candidates };
  return { kind: "internet", via: "direct", secure: true, candidates };
}
