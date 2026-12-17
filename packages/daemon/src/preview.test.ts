import { afterAll, describe, expect, test } from "bun:test";
import { spawn } from "node:child_process";
import { mkdtempSync, realpathSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { attributePorts, containerIsMine, httpCall, listeningPorts, loopbackTarget, parseLsofCwd, parseLsofListen } from "./preview.js";
import { parseSpecText, summarizeOpenApi } from "./openapi.js";

describe("lsof parsing", () => {
  test("listening sockets: IPv4 and IPv6 of one process collapse, bracketed addresses are cleaned", () => {
    const out = "p100\ncnode\nn127.0.0.1:3000\nn[::1]:3000\nn*:4000\np200\ncpostgres\nn*:5432\n";
    expect(parseLsofListen(out)).toEqual([
      { pid: 100, command: "node", address: "127.0.0.1", port: 3000 },
      { pid: 100, command: "node", address: "*", port: 4000 },
      { pid: 200, command: "postgres", address: "*", port: 5432 },
    ]);
  });
  test("cwd output", () => expect([...parseLsofCwd("p100\nn/work/a\np200\nn/work/b\n")]).toEqual([[100, "/work/a"], [200, "/work/b"]]));
  test("attribution by working directory, Maalem's own port hidden, no prefix confusion", () => {
    const ports = [
      { port: 3000, address: "*", pid: 1, command: "vite", cwd: "/data/wt/s1/web" },
      { port: 3001, address: "*", pid: 2, command: "x", cwd: "/data/wt/s10" }, // sibling with the same prefix
      { port: 4317, address: "*", pid: 3, command: "bun", cwd: "/data/wt/s1" },
      { port: 5432, address: "*", pid: 4, command: "postgres" },
    ];
    const r = attributePorts(ports, ["/data/wt/s1"], [4317]);
    expect(r.mine.map((p) => p.port)).toEqual([3000]);
    expect(r.others.map((p) => p.port)).toEqual([3001, 5432]);
  });
});

describe("a real local server is attributed to the directory it runs in", () => {
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), "maalem-port-")));
  const child = spawn("bun", ["-e", "const s = Bun.serve({ port: 0, fetch: () => new Response('hi') }); console.log(s.port); setInterval(() => {}, 1000)"], { cwd: dir, stdio: ["ignore", "pipe", "ignore"] });
  afterAll(() => child.kill());
  test("found by lsof, cwd inside the session dir", async () => {
    const port = await new Promise<number>((r) => child.stdout!.once("data", (d) => r(Number(String(d).trim()))));
    const found = (await listeningPorts()).find((p) => p.port === port);
    if (!found) return console.warn("lsof unavailable here: skipped");
    expect(found.cwd).toBe(dir);
    expect(attributePorts([found], [dir]).mine).toHaveLength(1);
  });
});

describe("docker attribution", () => {
  test("compose project folder or a bind mount inside the session counts, nothing else", () => {
    const dirs = ["/data/wt/s1"];
    expect(containerIsMine({ Id: "a", Config: { Labels: { "com.docker.compose.project.working_dir": "/data/wt/s1/infra" } } }, dirs)).toBe(true);
    expect(containerIsMine({ Id: "b", Mounts: [{ Type: "bind", Source: "/data/wt/s1/app" }] }, dirs)).toBe(true);
    expect(containerIsMine({ Id: "c", Mounts: [{ Type: "bind", Source: "/data/wt/s10/app" }] }, dirs)).toBe(false);
    expect(containerIsMine({ Id: "d", Mounts: [{ Type: "volume", Source: "/data/wt/s1/x" }] }, dirs)).toBe(false);
    expect(containerIsMine({ Id: "e" }, dirs)).toBe(false);
  });
});

describe("loopback fence", () => {
  test.each(["http://localhost:3000/x", "http://127.0.0.1:8080", "http://127.5.6.7/", "http://[::1]:9000/"])("allows %s", (u) => {
    expect(() => loopbackTarget(u)).not.toThrow();
  });
  test.each([
    ["http://169.254.169.254/latest/meta-data", "local addresses"],
    ["http://10.0.0.5/", "local addresses"],
    ["http://example.com/", "local addresses"],
    ["http://localhost.evil.com/", "local addresses"],
    ["http://127.0.0.1.evil.com/", "local addresses"],
    ["http://0.0.0.0:80/", "local addresses"],
    ["file:///etc/passwd", "http and https"],
    ["ftp://localhost/", "http and https"],
    ["http://user:pw@localhost/", "credentials"],
    ["nonsense", "invalid URL"],
  ])("refuses %s", (u, why) => {
    expect(() => loopbackTarget(u)).toThrow(why);
  });
  test("Maalem's own port is off limits", () => expect(() => loopbackTarget("http://127.0.0.1:4317/api/me", [4317])).toThrow("own port"));
});

describe("http client", () => {
  const server = Bun.serve({
    port: 0,
    fetch(req) {
      const u = new URL(req.url);
      if (u.pathname === "/redirect") return new Response(null, { status: 302, headers: { location: "http://169.254.169.254/" } });
      if (u.pathname === "/bin") return new Response(new Uint8Array([1, 0, 2, 3]));
      if (u.pathname === "/big") return new Response("x".repeat(2_100_000));
      if (u.pathname === "/slow") return new Promise<Response>(() => {});
      return Response.json({ method: req.method, q: u.search, auth: req.headers.get("authorization"), cookie: req.headers.get("cookie"), body: req.method === "GET" ? null : "echo" });
    },
  });
  afterAll(() => server.stop(true));
  const base = `http://127.0.0.1:${server.port}`;

  test("method, query, headers and body reach the server; cookies never do", async () => {
    const r = await httpCall({ method: "post", url: `${base}/a?x=1`, headers: [{ name: "Authorization", value: "Bearer t" }, { name: "Cookie", value: "maalem_token=secret" }, { name: "Host", value: "evil" }], body: "{}" });
    const j = JSON.parse(r.body);
    expect(r.status).toBe(200);
    expect(j).toMatchObject({ method: "POST", q: "?x=1", auth: "Bearer t", cookie: null, body: "echo" });
    expect(r.headers.find((h) => h.name === "content-type")?.value).toContain("json");
    expect(r.ms).toBeGreaterThanOrEqual(0);
  });
  test("GET ignores a body", async () => expect(JSON.parse((await httpCall({ method: "GET", url: base, headers: [], body: "zzz" })).body).body).toBeNull());
  test("redirects are shown, never followed", async () => {
    const r = await httpCall({ method: "GET", url: `${base}/redirect`, headers: [] });
    expect(r.status).toBe(302);
    expect(r.headers.find((h) => h.name === "location")?.value).toBe("http://169.254.169.254/");
  });
  test("binary bodies are flagged, huge ones truncated", async () => {
    expect((await httpCall({ method: "GET", url: `${base}/bin`, headers: [] })).binary).toBe(true);
    const big = await httpCall({ method: "GET", url: `${base}/big`, headers: [] });
    expect(big.truncated).toBe(true);
    expect(big.body.length).toBe(2_000_000);
    expect(big.size).toBe(2_100_000);
  });
  test("refused connections and odd methods give clear errors", async () => {
    await expect(httpCall({ method: "GET", url: "http://127.0.0.1:1/", headers: [] })).rejects.toThrow("nothing is listening");
    await expect(httpCall({ method: "TRACE", url: base, headers: [] })).rejects.toThrow("not allowed");
    await expect(httpCall({ method: "GET", url: base, headers: [{ name: "bad name", value: "x" }] })).rejects.toThrow("invalid header");
  });
});

const petstore = {
  openapi: "3.0.3",
  info: { title: "Pets", version: "1.2.0" },
  servers: [{ url: "http://localhost:8080/v1" }],
  paths: {
    "/pets": {
      get: { operationId: "listPets", tags: ["pets"], summary: "List pets", parameters: [{ name: "limit", in: "query", schema: { type: "integer", default: 10 } }] },
      post: { tags: ["pets"], summary: "Create", requestBody: { content: { "application/json": { schema: { $ref: "#/components/schemas/NewPet" } } } } },
    },
    "/pets/{id}": {
      parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
      get: { summary: "One pet", deprecated: true, parameters: [{ $ref: "#/components/parameters/Trace" }] },
    },
  },
  components: {
    parameters: { Trace: { name: "X-Trace", in: "header", schema: { type: "string" } } },
    schemas: {
      NewPet: { type: "object", required: ["name"], properties: { name: { type: "string", example: "Rex" }, tags: { type: "array", items: { type: "string" } }, owner: { $ref: "#/components/schemas/Owner" } } },
      Owner: { type: "object", properties: { name: { type: "string" }, pets: { type: "array", items: { $ref: "#/components/schemas/NewPet" } } } },
    },
  },
};

describe("OpenAPI summary", () => {
  const spec = summarizeOpenApi(petstore);
  test("title, servers, operations", () => {
    expect(spec).toMatchObject({ title: "Pets", version: "1.2.0", servers: ["http://localhost:8080/v1"] });
    expect(spec.operations.map((o) => `${o.method} ${o.path}`)).toEqual(["GET /pets", "POST /pets", "GET /pets/{id}"]);
  });
  test("parameters: path-level, $ref'd, defaults as examples, path ones required", () => {
    const one = spec.operations[2]!;
    expect(one.deprecated).toBe(true);
    expect(one.params).toEqual([
      { name: "id", in: "path", required: true, type: "string", example: "00000000-0000-0000-0000-000000000000" },
      { name: "X-Trace", in: "header", required: false, type: "string", example: "string" },
    ]);
    expect(spec.operations[0]!.params[0]).toMatchObject({ name: "limit", type: "integer", example: "10" });
  });
  test("request body example is built from the schema, survives recursive types", () => {
    const body = spec.operations[1]!.body!;
    expect(body.contentType).toBe("application/json");
    const ex = JSON.parse(body.example);
    expect(ex.name).toBe("Rex");
    expect(ex.tags).toEqual(["string"]);
    expect(ex.owner).toBeDefined();
  });
  test("Swagger 2.0 with a body parameter and host/basePath", () => {
    const s = summarizeOpenApi({ swagger: "2.0", info: { title: "Old" }, host: "localhost:9", basePath: "/api", schemes: ["http"], paths: { "/x": { put: { parameters: [{ in: "body", name: "b", schema: { type: "object", properties: { a: { type: "integer" } } } }] } } } });
    expect(s.servers).toEqual(["http://localhost:9/api"]);
    expect(JSON.parse(s.operations[0]!.body!.example)).toEqual({ a: 0 });
  });
  test("remote $ref is never followed; garbage is refused", () => {
    expect(() => summarizeOpenApi({ openapi: "3.0.0", paths: { "/a": { get: { requestBody: { $ref: "http://evil/x.json" } } } } })).not.toThrow();
    expect(() => summarizeOpenApi({ hello: 1 })).toThrow("not an OpenAPI");
    expect(() => summarizeOpenApi({ openapi: "3.0.0" })).toThrow("no `paths`");
    expect(() => summarizeOpenApi("x")).toThrow();
  });
  test("YAML and JSON text", () => {
    expect((parseSpecText('{"a":1}') as { a: number }).a).toBe(1);
    expect(summarizeOpenApi(parseSpecText("openapi: 3.0.0\ninfo:\n  title: Y\npaths:\n  /h:\n    get:\n      summary: hi\n")).operations[0]!.summary).toBe("hi");
  });
});
