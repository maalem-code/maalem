import { z } from "zod";

/**
 * What the Maalem hosted service ("relay") and the daemons and pages talk about. The service never sees a session's content unless the
 * peer-to-peer connection fails and the person allows the relayed fallback: it knows who owns which daemon, whether it is online, and
 * the names of its workspaces (nothing about sessions, never transcripts), so a phone can pick the daemon and the workspace to open.
 */

/** A workspace as the service shows it in the list of a daemon: its name only. */
export const workspaceBrief = z.object({
  id: z.string().min(1).max(100),
  name: z.string().max(200),
});
export type WorkspaceBrief = z.infer<typeof workspaceBrief>;

/** A daemon of the signed-in person, as their pages see it. */
export interface RelayDaemonInfo {
  id: string;
  name: string;
  online: boolean;
  lastSeen?: number;
  workspaces: WorkspaceBrief[];
}

export interface RelayUserInfo {
  id: string;
  login: string;
  name?: string;
  avatarUrl?: string;
}

/** Where a peer can reach a STUN server, and the relay fallback policy. */
export interface IceConfig {
  stun: string[];
  /** TURN servers (a relay of encrypted traffic, the standard fallback of WebRTC) with credentials made for this connection. */
  turn?: TurnServer[];
  /** Whether the service may carry the plaintext frames itself when no direct connection can be made (off by default: it then sees everything). */
  relayFallback: boolean;
}

export interface TurnServer {
  urls: string[];
  username: string;
  credential: string;
}

const peerId = z.string().min(1).max(100);
/** An opaque WebRTC signalling payload (offer, answer, ICE candidate): the service only forwards it. */
const signalData = z.unknown();
const frame = z.string().max(8 * 1024 * 1024);

/** Daemon → service, over `GET /daemon/ws` (header `Authorization: Bearer <daemon token>`). */
export const daemonToRelay = z.discriminatedUnion("t", [
  z.object({ t: z.literal("hello"), name: z.string().min(1).max(100), version: z.string().max(40), workspaces: z.array(workspaceBrief).max(200).default([]) }),
  z.object({ t: z.literal("workspaces"), list: z.array(workspaceBrief).max(200) }),
  /** What daemons older than the workspace list sent: accepted and ignored, so they stay connected. */
  z.object({ t: z.literal("sessions"), list: z.array(z.unknown()).max(500) }),
  z.object({ t: z.literal("signal"), peer: peerId, data: signalData }),
  z.object({ t: z.literal("frame"), peer: peerId, data: frame }),
  /** The daemon ended this page's connection (signed out, account revoked): the page is told why. */
  z.object({ t: z.literal("peer_close"), peer: peerId, reason: z.string().max(200) }),
  z.object({ t: z.literal("pong") }),
]);
export type DaemonToRelay = z.infer<typeof daemonToRelay>;

/** Service → daemon. */
export type RelayToDaemon =
  | { t: "ready"; daemonId: string; ice: IceConfig }
  | { t: "peer"; peer: string; user: RelayUserInfo }
  | { t: "signal"; peer: string; data: unknown }
  | { t: "frame"; peer: string; data: string }
  | { t: "peer_gone"; peer: string }
  | { t: "ping" };

/** Page → service, over `GET /app/ws` (the signed-in cookie). */
export const appToRelay = z.discriminatedUnion("t", [
  z.object({ t: z.literal("connect"), daemon: z.string().min(1).max(100) }),
  z.object({ t: z.literal("signal"), daemon: z.string().min(1).max(100), data: signalData }),
  z.object({ t: z.literal("frame"), daemon: z.string().min(1).max(100), data: frame }),
  z.object({ t: z.literal("leave"), daemon: z.string().min(1).max(100) }),
  z.object({ t: z.literal("pong") }),
]);
export type AppToRelay = z.infer<typeof appToRelay>;

/** Service → page. */
export type RelayToApp =
  | { t: "me"; user: RelayUserInfo; ice: IceConfig }
  | { t: "daemons"; list: RelayDaemonInfo[] }
  | { t: "connected"; daemon: string; peer: string }
  | { t: "signal"; daemon: string; data: unknown }
  | { t: "frame"; daemon: string; data: string }
  | { t: "daemon_offline"; daemon: string }
  | { t: "peer_closed"; daemon: string; reason: string }
  | { t: "error"; message: string }
  | { t: "ping" };

/** What a daemon says about its link to the hosted service (admins see it in the settings). */
export type RelayLinkStatus =
  | { state: "off" }
  | { state: "pairing"; code: string; verifyUrl: string; expiresAt: number }
  | { state: "connecting" | "online"; url: string }
  | { state: "error"; message: string; url?: string };

/** `POST /api/pair`: a daemon asks to be attached to an account. */
export const pairStart = z.object({ name: z.string().min(1).max(100) });
export interface PairStarted {
  /** What the person types or sees on the approval page, like `ABCD-EFGH`. */
  code: string;
  /** Kept by the daemon; proves it is the one that asked. */
  deviceSecret: string;
  verifyUrl: string;
  expiresInSeconds: number;
}
/** `POST /api/pair/poll` */
export const pairPoll = z.object({ code: z.string().min(1).max(20), deviceSecret: z.string().min(10).max(200) });
export type PairPolled = { status: "pending" } | { status: "expired" } | { status: "approved"; daemonId: string; daemonToken: string };
