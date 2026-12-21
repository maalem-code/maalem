import { randomBytes, randomInt } from "node:crypto";
import type { PairPolled, PairStarted } from "@maalem/protocol";
import { randomSecret, safeEqual, sha256 } from "./crypto.js";
import type { RelayStore } from "./store.js";

// no 0/O/1/I: a code read aloud or typed from a screen
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const newCode = (): string => {
  const pick = () => Array.from({ length: 4 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
  return `${pick()}-${pick()}`;
};
/** What a person typed, brought to the stored form (upper case, dash after four characters). */
export const normaliseCode = (s: string): string => {
  const c = s.toUpperCase().replace(/[^A-Z0-9]/g, "");
  return c.length === 8 ? `${c.slice(0, 4)}-${c.slice(4)}` : s.toUpperCase().trim();
};

export const PAIRING_TTL_MS = 10 * 60 * 1000;

/**
 * Attaching a daemon to an account, device-flow style: the daemon asks for a code, a signed-in person approves it on the website, the
 * daemon collects its token. The token is made at collection and returned once; only its hash is stored.
 */
export class Pairing {
  constructor(private readonly store: RelayStore, private readonly publicUrl: string, private readonly now: () => number = Date.now) {}

  async start(daemonName: string): Promise<PairStarted> {
    const deviceSecret = randomBytes(24).toString("base64url");
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = newCode();
      try {
        await this.store.createPairing({ code, secretHash: sha256(deviceSecret), daemonName, createdAt: this.now(), expiresAt: this.now() + PAIRING_TTL_MS, status: "pending" });
        return { code, deviceSecret, verifyUrl: `${this.publicUrl}/pair?code=${code}`, expiresInSeconds: PAIRING_TTL_MS / 1000 };
      } catch {
        /* the (rare) collision with a live code: draw another */
      }
    }
    throw new Error("could not allocate a pairing code");
  }

  /** What the approval page shows before the person confirms. */
  async describe(code: string): Promise<{ daemonName: string } | undefined> {
    const p = await this.store.pairing(normaliseCode(code));
    return p && p.status === "pending" && p.expiresAt > this.now() ? { daemonName: p.daemonName } : undefined;
  }

  async approve(code: string, ownerId: string): Promise<boolean> {
    return this.store.approvePairing(normaliseCode(code), ownerId, this.now());
  }

  async poll(code: string, deviceSecret: string): Promise<PairPolled> {
    const c = normaliseCode(code);
    const p = await this.store.pairing(c);
    // the same answer for an unknown code and a wrong secret: nothing to learn by guessing
    if (!p || !safeEqual(p.secretHash, sha256(deviceSecret))) return { status: "expired" };
    if (p.status === "consumed" || (p.status === "pending" && p.expiresAt <= this.now())) return { status: "expired" };
    if (p.status === "pending") return { status: "pending" };
    const taken = await this.store.consumePairing(c);
    if (!taken?.ownerId) return { status: "expired" };
    const daemonToken = randomSecret("mld");
    const daemonId = randomBytes(9).toString("base64url");
    await this.store.createDaemon({ id: daemonId, ownerId: taken.ownerId, name: taken.daemonName, tokenHash: sha256(daemonToken), createdAt: this.now(), workspaces: [] });
    return { status: "approved", daemonId, daemonToken };
  }
}
