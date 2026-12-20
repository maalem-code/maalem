import { createHmac } from "node:crypto";
import type { IceConfig, TurnServer } from "@maalem/protocol";

export interface TurnConfig {
  urls: string[];
  /** The shared secret of the TURN server (coturn's `static-auth-secret`). Never sent to anybody. */
  secret: string;
  ttlSeconds: number;
}

/**
 * Time-limited TURN credentials, the scheme coturn calls "TURN REST API": the username is `<expiry>:<who>` and the password the
 * HMAC-SHA1 of it with the shared secret, so the TURN server needs no database and a leaked credential stops working by itself.
 */
export function turnCredentials(c: TurnConfig, who: string, nowMs: number): TurnServer {
  const username = `${Math.floor(nowMs / 1000) + c.ttlSeconds}:${who}`;
  return { urls: c.urls, username, credential: createHmac("sha1", c.secret).update(username).digest("base64") };
}

/** The ICE settings for one connection: the base ones plus fresh TURN credentials when a TURN server is configured. */
export function iceFor(base: IceConfig, turn: TurnConfig | undefined, who: string, nowMs: number): IceConfig {
  return turn ? { ...base, turn: [turnCredentials(turn, who, nowMs)] } : base;
}
