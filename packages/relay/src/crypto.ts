import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const sha256 = (s: string): string => createHash("sha256").update(s).digest("hex");

/** A random secret with a recognisable prefix (`mld_` for daemons), 256 bits. */
export const randomSecret = (prefix: string): string => `${prefix}_${randomBytes(32).toString("base64url")}`;

export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

const b64 = (s: string) => Buffer.from(s).toString("base64url");
const unb64 = (s: string) => Buffer.from(s, "base64url").toString();
const mac = (data: string, secret: string) => createHmac("sha256", secret).update(data).digest("base64url");

/** `payload.expiry.signature`: a value the browser carries but cannot forge. `payload` may be any string. */
export function sign(payload: string, expiresAt: number, secret: string): string {
  const body = `${b64(payload)}.${expiresAt}`;
  return `${body}.${mac(body, secret)}`;
}

/** The payload of a signed value, or undefined when it was tampered with or has expired. */
export function verify(value: string | undefined, secret: string, now: number): string | undefined {
  if (!value) return undefined;
  const parts = value.split(".");
  if (parts.length !== 3) return undefined;
  const [p, exp, sig] = parts as [string, string, string];
  if (!safeEqual(sig, mac(`${p}.${exp}`, secret))) return undefined;
  if (!(Number(exp) > now)) return undefined;
  return unb64(p);
}

/** Parses a `Cookie` header. */
export function parseCookies(header: string | null | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (header ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i < 1) continue;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
