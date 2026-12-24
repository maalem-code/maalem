import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { IceConfig } from "@maalem/protocol";
import type { TurnConfig } from "./turn.js";

export interface RelayConfig {
  port: number;
  /** The address people and daemons use to reach the service, no trailing slash (`https://relay.example.com`). */
  publicUrl: string;
  github: { clientId: string; clientSecret: string };
  /** The origin previewed apps run on (`RELAY_PREVIEW_URL`, a host of its own). Without it there is no remote Web preview. */
  previewUrl?: string;
  /** Signs the session cookie. */
  sessionSecret: string;
  mongoUri: string | undefined;
  mongoDb: string | undefined;
  ice: IceConfig;
  /** UDP port of the built-in STUN server; 0 turns it off (when a STUN server is run elsewhere and listed in `ice.stun`). */
  stunPort: number;
  /** A TURN server whose credentials the service hands out (`RELAY_TURN_URLS` + `RELAY_TURN_SECRET`). */
  turn?: TurnConfig;
  /** The built UI to serve to signed-in people (`RELAY_UI`; the repository's own build when it exists). Without it, a plain landing page. */
  uiDir?: string;
}

/** The UI build of this repository, when running from a checkout that has built it. */
function defaultUi(): string | undefined {
  const d = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../ui/dist");
  return existsSync(path.join(d, "index.html")) ? d : undefined;
}

const need = (env: Record<string, string | undefined>, k: string): string => {
  const v = env[k]?.trim();
  if (!v) throw new Error(`${k} is required`);
  return v;
};

/** Reads the service's settings from the environment. Anything missing that cannot be guessed safely is an error at start. */
export function configFromEnv(env: Record<string, string | undefined> = process.env): RelayConfig {
  const publicUrl = need(env, "RELAY_PUBLIC_URL").replace(/\/+$/, "");
  if (!/^https?:\/\//.test(publicUrl)) throw new Error("RELAY_PUBLIC_URL must start with http:// or https://");
  const host = new URL(publicUrl).hostname;
  const stunPort = env.RELAY_STUN_PORT === undefined ? 3478 : Number(env.RELAY_STUN_PORT);
  if (!Number.isInteger(stunPort) || stunPort < 0 || stunPort > 65535) throw new Error("RELAY_STUN_PORT must be a port number (0 turns the built-in STUN server off)");
  const stun = (env.RELAY_STUN_URLS ?? (stunPort ? `stun:${host}:${stunPort}` : "")).split(",").map((s) => s.trim()).filter(Boolean);
  const secret = env.RELAY_SESSION_SECRET?.trim();
  if (!secret && publicUrl.startsWith("https://")) throw new Error("RELAY_SESSION_SECRET is required behind https (a random secret would sign out everybody at each restart)");
  const turnUrls = (env.RELAY_TURN_URLS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const turnSecret = env.RELAY_TURN_SECRET?.trim();
  if (turnUrls.length && !turnSecret) throw new Error("RELAY_TURN_SECRET is required with RELAY_TURN_URLS");
  const turn: TurnConfig | undefined = turnUrls.length && turnSecret ? { urls: turnUrls, secret: turnSecret, ttlSeconds: Number(env.RELAY_TURN_TTL ?? 3600) } : undefined;
  const uiDir = env.RELAY_UI?.trim() ? path.resolve(env.RELAY_UI.trim()) : defaultUi();
  const previewUrl = env.RELAY_PREVIEW_URL?.trim().replace(/\/+$/, "") || undefined;
  if (previewUrl && (!/^https?:\/\//.test(previewUrl) || new URL(previewUrl).host === new URL(publicUrl).host)) throw new Error("RELAY_PREVIEW_URL must be an http(s) address on a host other than RELAY_PUBLIC_URL's");
  return {
    ...(previewUrl ? { previewUrl } : {}),
    port: Number(env.PORT ?? 8080),
    publicUrl,
    github: { clientId: need(env, "GITHUB_CLIENT_ID"), clientSecret: need(env, "GITHUB_CLIENT_SECRET") },
    sessionSecret: secret ?? randomBytes(32).toString("base64url"),
    mongoUri: env.MONGODB_URI?.trim() || undefined,
    mongoDb: env.MONGODB_DB?.trim() || undefined,
    ice: { stun, relayFallback: env.RELAY_FALLBACK === "on" },
    stunPort,
    ...(uiDir ? { uiDir } : {}),
    ...(turn ? { turn } : {}),
  };
}
