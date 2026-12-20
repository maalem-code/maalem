import { describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { iceFor, turnCredentials } from "./turn.js";

const cfg = { urls: ["turn:turn.example.com:3478"], secret: "s3cret", ttlSeconds: 3600 };
describe("TURN credentials", () => {
  test("username carries the expiry, the password is the HMAC-SHA1 coturn expects", () => {
    const c = turnCredentials(cfg, "user-1", 1_000_000);
    expect(c.username).toBe("4600:user-1");
    expect(c.credential).toBe(createHmac("sha1", "s3cret").update("4600:user-1").digest("base64"));
    expect(c.urls).toEqual(cfg.urls);
  });
  test("the secret itself is never in what is sent", () => {
    expect(JSON.stringify(iceFor({ stun: [], relayFallback: false }, cfg, "u", 0))).not.toContain("s3cret");
  });
  test("without a TURN server the base settings are returned as they are", () => {
    const base = { stun: ["stun:a:1"], relayFallback: false };
    expect(iceFor(base, undefined, "u", 0)).toBe(base);
  });
});
