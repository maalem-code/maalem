import { execFile } from "node:child_process";
import path from "node:path";

const run = (file: string, args: string[], opts: { cwd?: string; timeout?: number; merge?: boolean } = {}) =>
  new Promise<string>((resolve, reject) => {
    execFile(file, args, { timeout: opts.timeout ?? 10_000, maxBuffer: 16 * 1024 * 1024, ...(opts.cwd ? { cwd: opts.cwd } : {}) }, (err, stdout, stderr) => {
      if (err) reject(Object.assign(new Error((stderr || err.message).toString().trim().split("\n").slice(-3).join("\n")), { code: (err as { code?: unknown }).code }));
      else resolve(opts.merge ? `${stdout}${stderr}` : stdout); // `docker logs` writes the container's stderr to ours
    });
  });

const within = (dir: string, dirs: string[]) => dirs.some((d) => dir === d || dir.startsWith(d + path.sep));

// ---------------------------------------------------------------------------------------------
// Local servers
// ---------------------------------------------------------------------------------------------

export interface ListeningPort {
  port: number;
  address: string;
  pid: number;
  command: string;
  /** Working directory of the process, when it could be read. */
  cwd?: string;
}

/** Parse `lsof -F pcn` output of listening sockets. One entry per (pid, port). */
export function parseLsofListen(out: string): ListeningPort[] {
  const res: ListeningPort[] = [];
  let pid = 0;
  let command = "";
  for (const line of out.split("\n")) {
    const tag = line[0];
    const val = line.slice(1);
    if (tag === "p") pid = Number(val);
    else if (tag === "c") command = val;
    else if (tag === "n") {
      const m = /^(.*):(\d+)$/.exec(val);
      if (m && pid) res.push({ port: Number(m[2]), address: m[1]!.replace(/^\[|\]$/g, ""), pid, command });
    }
  }
  // one row per pid+port (IPv4 and IPv6 listeners show twice)
  const seen = new Set<string>();
  return res.filter((r) => (seen.has(`${r.pid}:${r.port}`) ? false : (seen.add(`${r.pid}:${r.port}`), true)));
}

/** `lsof -d cwd -F pn`: pid -> working directory. */
export function parseLsofCwd(out: string): Map<number, string> {
  const m = new Map<number, string>();
  let pid = 0;
  for (const line of out.split("\n")) {
    if (line[0] === "p") pid = Number(line.slice(1));
    else if (line[0] === "n" && pid) m.set(pid, line.slice(1));
  }
  return m;
}

/** Everything listening on TCP right now, with each process's working directory. Empty if `lsof` is unavailable. */
export async function listeningPorts(): Promise<ListeningPort[]> {
  let ports: ListeningPort[];
  try {
    ports = parseLsofListen(await run("lsof", ["-nP", "-iTCP", "-sTCP:LISTEN", "-Fpcn"]));
  } catch {
    return [];
  }
  if (!ports.length) return [];
  try {
    const cwds = parseLsofCwd(await run("lsof", ["-nP", "-a", "-d", "cwd", "-Fpn", "-p", [...new Set(ports.map((p) => p.pid))].join(",")]));
    for (const p of ports) {
      const c = cwds.get(p.pid);
      if (c) p.cwd = c;
    }
  } catch {
    /* some processes are not ours: their cwd stays unknown */
  }
  return ports;
}

/** Split the listening ports into those started from one of the session's directories and the rest. */
export function attributePorts(ports: ListeningPort[], sessionDirs: string[], own: number[] = []) {
  const mine: ListeningPort[] = [];
  const others: ListeningPort[] = [];
  for (const p of ports) {
    if (own.includes(p.port)) continue; // Maalem itself
    (p.cwd && within(p.cwd, sessionDirs) ? mine : others).push(p);
  }
  const byPort = (a: ListeningPort, b: ListeningPort) => a.port - b.port;
  return { mine: mine.sort(byPort), others: others.sort(byPort).slice(0, 60) };
}

// ---------------------------------------------------------------------------------------------
// Docker (through the CLI: the user's own docker, nothing else)
// ---------------------------------------------------------------------------------------------

export interface ContainerInfo {
  id: string;
  name: string;
  image: string;
  state: string;
  status: string;
  ports: string;
  /** Started from this session's worktrees (compose project folder, or a bind mount of it). */
  mine: boolean;
}

const CONTAINER_ID = /^[0-9a-f]{12,64}$/;

interface Inspect {
  Id: string;
  Config?: { Labels?: Record<string, string> };
  Mounts?: { Type?: string; Source?: string }[];
}

/** A container belongs to a session when its compose project lives in, or it bind-mounts, one of the session's directories. */
export function containerIsMine(i: Inspect, sessionDirs: string[]): boolean {
  const wd = i.Config?.Labels?.["com.docker.compose.project.working_dir"];
  if (wd && within(wd, sessionDirs)) return true;
  return (i.Mounts ?? []).some((m) => m.Type === "bind" && m.Source && within(m.Source, sessionDirs));
}

export type DockerState = { ok: true; containers: ContainerInfo[] } | { ok: false; reason: string };

export async function dockerContainers(sessionDirs: string[]): Promise<DockerState> {
  let rows: string;
  try {
    rows = await run("docker", ["ps", "-a", "--no-trunc", "--format", "{{json .}}"], { timeout: 8000 });
  } catch (e) {
    const msg = (e as Error).message;
    if ((e as { code?: unknown }).code === "ENOENT") return { ok: false, reason: "docker is not installed" };
    return { ok: false, reason: /daemon|socket|connect/i.test(msg) ? "the Docker daemon is not running" : msg.slice(0, 200) };
  }
  const list = rows
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as { ID: string; Names: string; Image: string; State: string; Status: string; Ports: string });
  const mineIds = new Set<string>();
  if (list.length) {
    try {
      const inspected = JSON.parse(await run("docker", ["inspect", ...list.map((c) => c.ID)], { timeout: 15_000 })) as Inspect[];
      for (const i of inspected) if (containerIsMine(i, sessionDirs)) mineIds.add(i.Id);
    } catch {
      /* attribution is best effort */
    }
  }
  return {
    ok: true,
    containers: list
      .map((c) => ({ id: c.ID.slice(0, 12), name: c.Names, image: c.Image, state: c.State, status: c.Status, ports: c.Ports, mine: mineIds.has(c.ID) }))
      .sort((a, b) => Number(b.mine) - Number(a.mine) || a.name.localeCompare(b.name)),
  };
}

/** Logs and start/stop/restart only for containers that belong to the session: the others are the user's own business. */
export async function dockerAct(id: string, what: "logs" | "start" | "stop" | "restart", sessionDirs: string[]): Promise<string> {
  if (!CONTAINER_ID.test(id)) throw new Error("invalid container id");
  const state = await dockerContainers(sessionDirs);
  if (!state.ok) throw new Error(state.reason);
  const c = state.containers.find((x) => x.id === id.slice(0, 12));
  if (!c) throw new Error("unknown container");
  if (!c.mine) throw new Error("this container was not started from this session's worktrees");
  if (what === "logs") return run("docker", ["logs", "--tail", "300", "--timestamps", c.id], { timeout: 15_000, merge: true });
  await run("docker", [what, c.id], { timeout: 60_000 });
  return "";
}

// ---------------------------------------------------------------------------------------------
// HTTP client (the "Postman" part): loopback targets only
// ---------------------------------------------------------------------------------------------

/** Only the machine itself: names or addresses that cannot point at the internal network or a cloud metadata service. */
export function loopbackTarget(raw: string, forbiddenPorts: number[] = []): URL {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Error("invalid URL");
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("only http and https URLs are allowed");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  const ok = host === "localhost" || host === "::1" || /^127(\.\d{1,3}){3}$/.test(host);
  if (!ok) throw new Error("only local addresses (localhost, 127.x.x.x, ::1) can be called from here");
  if (u.username || u.password) throw new Error("credentials in the URL are not allowed: use an Authorization header");
  const port = Number(u.port || (u.protocol === "https:" ? 443 : 80));
  if (forbiddenPorts.includes(port)) throw new Error("this is Maalem's own port");
  return u;
}

export interface HttpCall {
  method: string;
  url: string;
  headers: { name: string; value: string }[];
  body?: string;
}
export interface HttpResult {
  status: number;
  statusText: string;
  headers: { name: string; value: string }[];
  body: string;
  binary: boolean;
  truncated: boolean;
  ms: number;
  size: number;
}

const METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]);
const FORBIDDEN_REQUEST_HEADERS = new Set(["host", "connection", "content-length", "transfer-encoding", "upgrade", "cookie"]);
export const MAX_RESPONSE = 2_000_000;

export async function httpCall(call: HttpCall, forbiddenPorts: number[] = [], fetchImpl: typeof fetch = fetch): Promise<HttpResult> {
  const method = call.method.toUpperCase();
  if (!METHODS.has(method)) throw new Error(`method ${call.method} not allowed`);
  const url = loopbackTarget(call.url, forbiddenPorts);
  const headers = new Headers();
  for (const h of call.headers) {
    const name = h.name.trim();
    if (!name || FORBIDDEN_REQUEST_HEADERS.has(name.toLowerCase())) continue;
    try {
      headers.append(name, h.value);
    } catch {
      throw new Error(`invalid header "${name}"`);
    }
  }
  const t0 = performance.now();
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 20_000);
  try {
    // redirect: "manual": a redirect to somewhere else is shown, never followed (it could leave the loopback fence)
    const res = await fetchImpl(url, { method, headers, redirect: "manual", signal: ctl.signal, ...(call.body && method !== "GET" && method !== "HEAD" ? { body: call.body } : {}) });
    const buf = new Uint8Array(await res.arrayBuffer());
    const size = buf.length;
    const truncated = size > MAX_RESPONSE;
    const slice = truncated ? buf.subarray(0, MAX_RESPONSE) : buf;
    const binary = slice.subarray(0, 4000).includes(0);
    return {
      status: res.status,
      statusText: res.statusText,
      headers: [...res.headers].map(([name, value]) => ({ name, value })),
      body: binary ? "" : new TextDecoder().decode(slice),
      binary,
      truncated,
      ms: Math.round(performance.now() - t0),
      size,
    };
  } catch (e) {
    if ((e as Error).name === "AbortError") throw new Error("no answer after 20 seconds");
    const code = (e as { cause?: { code?: string }; code?: string }).cause?.code ?? (e as { code?: string }).code;
    const refused = code === "ECONNREFUSED" || /ECONNREFUSED|Unable to connect/i.test(String((e as Error).message));
    throw new Error(refused ? "connection refused: nothing is listening there" : String((e as Error).message ?? e));
  } finally {
    clearTimeout(timer);
  }
}
