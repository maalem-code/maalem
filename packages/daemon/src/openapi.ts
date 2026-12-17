/** A flat, UI-ready view of an OpenAPI 3.x / Swagger 2.0 document: what can be called and with what. */
import type { ApiOperation, ApiParam, ApiSpec } from "@maalem/protocol";

type J = Record<string, any>;
const METHODS = ["get", "post", "put", "patch", "delete", "head", "options"];

function resolveRef(root: J, ref: string): J | undefined {
  if (!ref.startsWith("#/")) return undefined; // remote references are never fetched
  let cur: any = root;
  for (const part of ref.slice(2).split("/")) {
    cur = cur?.[part.replace(/~1/g, "/").replace(/~0/g, "~")];
    if (cur === undefined) return undefined;
  }
  return cur;
}
/** Follow `$ref` chains (bounded: documents can loop). */
function deref(root: J, node: any, depth = 0): any {
  let cur = node;
  for (let i = 0; i < 20 && cur && typeof cur === "object" && typeof cur.$ref === "string"; i++) cur = resolveRef(root, cur.$ref);
  return depth > 40 ? undefined : cur;
}

export function exampleOf(root: J, schemaIn: any, depth = 0, seen: string[] = []): unknown {
  if (schemaIn && typeof schemaIn === "object" && typeof schemaIn.$ref === "string") {
    if (seen.includes(schemaIn.$ref) || seen.length > 6) return null; // recursive type: stop
    seen = [...seen, schemaIn.$ref];
  }
  const s = deref(root, schemaIn);
  if (!s || typeof s !== "object" || depth > 6) return null;
  if (s.example !== undefined) return s.example;
  if (s.default !== undefined) return s.default;
  if (Array.isArray(s.enum) && s.enum.length) return s.enum[0];
  if (Array.isArray(s.allOf)) {
    const merged: J = {};
    for (const part of s.allOf) {
      const e = exampleOf(root, part, depth + 1, seen);
      if (e && typeof e === "object" && !Array.isArray(e)) Object.assign(merged, e);
    }
    return merged;
  }
  for (const key of ["oneOf", "anyOf"]) if (Array.isArray(s[key]) && s[key].length) return exampleOf(root, s[key][0], depth + 1, seen);
  const type = s.type ?? (s.properties ? "object" : s.items ? "array" : undefined);
  switch (type) {
    case "object": {
      const out: J = {};
      for (const [k, v] of Object.entries<any>(s.properties ?? {})) out[k] = exampleOf(root, v, depth + 1, seen);
      return out;
    }
    case "array":
      return [exampleOf(root, s.items, depth + 1, seen)];
    case "integer":
    case "number":
      return s.minimum ?? 0;
    case "boolean":
      return false;
    case "string":
      return s.format === "date-time" ? "2026-01-01T00:00:00Z" : s.format === "date" ? "2026-01-01" : s.format === "uuid" ? "00000000-0000-0000-0000-000000000000" : s.format === "email" ? "user@example.com" : "string";
    default:
      return null;
  }
}

const typeOf = (root: J, schema: any): string => {
  const s = deref(root, schema);
  if (!s) return "any";
  if (s.type === "array") return `${typeOf(root, s.items)}[]`;
  return s.type ?? (s.enum ? "enum" : "any");
};

export function summarizeOpenApi(doc: unknown): ApiSpec {
  if (!doc || typeof doc !== "object") throw new Error("not an OpenAPI document");
  const root = doc as J;
  const swagger2 = typeof root.swagger === "string" && root.swagger.startsWith("2");
  if (!swagger2 && typeof root.openapi !== "string") throw new Error("not an OpenAPI or Swagger document (no `openapi` or `swagger` field)");
  if (!root.paths || typeof root.paths !== "object") throw new Error("the document has no `paths`");

  const servers: string[] = swagger2
    ? root.host ? (root.schemes?.length ? root.schemes : ["http"]).map((sc: string) => `${sc}://${root.host}${root.basePath ?? ""}`) : []
    : (root.servers ?? []).map((sv: J) => String(sv.url));

  const operations: ApiOperation[] = [];
  for (const [p, itemIn] of Object.entries<any>(root.paths)) {
    const item = deref(root, itemIn) ?? {};
    for (const method of METHODS) {
      const op = deref(root, item[method]);
      if (!op) continue;
      const all = [...(item.parameters ?? []), ...(op.parameters ?? [])].map((x) => deref(root, x)).filter(Boolean);
      // an operation-level parameter overrides a path-level one with the same name and location
      const params = new Map<string, ApiParam>();
      let body: ApiOperation["body"];
      for (const prm of all) {
        if (prm.in === "body") {
          body = { contentType: op.consumes?.[0] ?? root.consumes?.[0] ?? "application/json", example: JSON.stringify(exampleOf(root, prm.schema), null, 2) };
        } else if (prm.in === "path" || prm.in === "query" || prm.in === "header") {
          const schema = prm.schema ?? prm;
          const ex = prm.example ?? exampleOf(root, schema);
          params.set(`${prm.in}:${prm.name}`, {
            name: prm.name, in: prm.in, required: prm.in === "path" || Boolean(prm.required), type: typeOf(root, schema),
            ...(ex !== null && ex !== undefined && typeof ex !== "object" ? { example: String(ex) } : {}),
          });
        }
      }
      const rb = deref(root, op.requestBody);
      if (rb?.content && typeof rb.content === "object") {
        const ct = Object.keys(rb.content).find((c) => c.includes("json")) ?? Object.keys(rb.content)[0];
        if (ct) {
          const media = rb.content[ct];
          const ex = media.example ?? Object.values<any>(media.examples ?? {})[0]?.value ?? exampleOf(root, media.schema);
          body = { contentType: ct, example: typeof ex === "string" ? ex : JSON.stringify(ex, null, 2) };
        }
      }
      operations.push({
        id: op.operationId ?? `${method} ${p}`,
        method: method.toUpperCase(),
        path: p,
        summary: String(op.summary ?? op.description ?? "").split("\n")[0]!.slice(0, 200),
        tag: String(op.tags?.[0] ?? ""),
        deprecated: Boolean(op.deprecated),
        params: [...params.values()],
        ...(body ? { body } : {}),
      });
    }
  }
  return { title: String(root.info?.title ?? "API"), version: String(root.info?.version ?? ""), servers, operations };
}

/** JSON first; YAML through Bun's own parser. */
export function parseSpecText(text: string): unknown {
  const t = text.trimStart();
  if (t.startsWith("{")) return JSON.parse(text);
  const yaml = (globalThis as { Bun?: { YAML?: { parse(s: string): unknown } } }).Bun?.YAML;
  if (!yaml) throw new Error("YAML documents need Bun");
  return yaml.parse(text);
}
