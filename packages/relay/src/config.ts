import { randomBytes } from "node:crypto";
import type { IceConfig } from "@maalem/protocol";

export interface RelayConfig {
  port: number;
  /** The address people and daemons use to reach the service, no trailing slash (`https://relay.example.com`). */
  publicUrl: string;
  github: { clientId: string; clientSecret: string };
  /** Signs the session cookie. */
  sessionSecret: string;
  mongoUri: string | undefined;
  mongoDb: string | undefined;
  ice: IceConfig;
  /** UDP port of the built-in STUN server; 0 turns it off (when a STUN server is run elsewhere and listed in `ice.stun`). */
  stunPort: number;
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
  return {
    port: Number(env.PORT ?? 8080),
    publicUrl,
    github: { clientId: need(env, "GITHUB_CLIENT_ID"), clientSecret: need(env, "GITHUB_CLIENT_SECRET") },
    sessionSecret: secret ?? randomBytes(32).toString("base64url"),
    mongoUri: env.MONGODB_URI?.trim() || undefined,
    mongoDb: env.MONGODB_DB?.trim() || undefined,
    ice: { stun, relayFallback: env.RELAY_FALLBACK !== "off" },
    stunPort,
  };
}
