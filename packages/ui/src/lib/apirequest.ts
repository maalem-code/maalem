import type { ApiOperation, ApiParam } from "@maalem/protocol";

export type Values = Record<string, string>;
export const paramKey = (p: Pick<ApiParam, "in" | "name">) => `${p.in}:${p.name}`;

/** Join a base ("http://localhost:8080/v1", or a relative server like "/v1" resolved on `origin`) and an operation path. */
export function baseFor(server: string | undefined, origin: string): string {
  const s = (server ?? "").trim();
  if (!s) return origin;
  if (/^https?:\/\//i.test(s)) return s.replace(/\/+$/, "");
  return origin.replace(/\/+$/, "") + "/" + s.replace(/^\/+|\/+$/g, "");
}

/** Substitute `{name}` path parameters (URL-encoded) and append the filled query parameters. Missing path parameters are reported. */
export function buildUrl(base: string, op: Pick<ApiOperation, "path" | "params">, values: Values): { url: string; missing: string[] } {
  const missing: string[] = [];
  const path = op.path.replace(/\{([^}]+)\}/g, (_, name: string) => {
    const v = values[paramKey({ in: "path", name })]?.trim();
    if (!v) missing.push(name);
    return v ? encodeURIComponent(v) : `{${name}}`;
  });
  const q = new URLSearchParams();
  for (const p of op.params) if (p.in === "query") {
    const v = values[paramKey(p)];
    if (v !== undefined && v !== "") q.append(p.name, v);
  }
  const qs = q.toString();
  return { url: `${base.replace(/\/+$/, "")}${path}${qs ? `?${qs}` : ""}`, missing };
}

/** Headers declared by the operation, filled in, plus the content type of the body. */
export function headersFor(op: Pick<ApiOperation, "params" | "body">, values: Values, extra: { name: string; value: string }[]) {
  const out: { name: string; value: string }[] = [];
  for (const p of op.params) if (p.in === "header") {
    const v = values[paramKey(p)];
    if (v) out.push({ name: p.name, value: v });
  }
  if (op.body && !extra.some((h) => h.name.toLowerCase() === "content-type")) out.push({ name: "Content-Type", value: op.body.contentType });
  return [...out, ...extra.filter((h) => h.name.trim())];
}

export function prettyBody(headers: { name: string; value: string }[], body: string): { text: string; json: boolean } {
  const ct = headers.find((h) => h.name.toLowerCase() === "content-type")?.value ?? "";
  if (ct.includes("json") || /^\s*[[{]/.test(body)) {
    try {
      return { text: JSON.stringify(JSON.parse(body), null, 2), json: true };
    } catch {
      /* not JSON after all */
    }
  }
  return { text: body, json: false };
}

/** Never keep credentials in the browser's storage. */
const SECRET = /^(authorization|cookie|x-api-key|proxy-authorization)$/i;
export const withoutSecrets = (h: { name: string; value: string }[]) => h.map((x) => (SECRET.test(x.name) ? { ...x, value: "" } : x));
