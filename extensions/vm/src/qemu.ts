import path from "node:path";

/**
 * The QEMU machines running on the daemon's machine, and where their screen (VNC) and serial consoles can be reached.
 * Read from the processes' command lines: only what QEMU itself listens on locally is offered.
 */
export interface Endpoint {
  kind: "screen" | "serial";
  /** Loopback TCP port, or a unix socket path (absolute, or relative to the process's directory). */
  port?: number;
  path?: string;
  /** A telnet serial: the stream carries negotiation bytes. */
  telnet?: boolean;
}
export interface QemuProcess {
  pid: number;
  name: string;
  command: string;
  endpoints: Endpoint[];
}

const LOCAL = new Set(["", "127.0.0.1", "localhost", "0.0.0.0", "::", "[::]", "::1", "[::1]"]);
const port = (s: string) => {
  const n = Number(s);
  return /^\d+$/.test(s) && n > 0 && n < 65536 ? n : undefined;
};

/** `-vnc host:display` or `unix:path`. */
function vnc(value: string): Endpoint | undefined {
  const spec = value.split(",")[0]!;
  if (spec.startsWith("unix:")) return { kind: "screen", path: spec.slice(5) };
  const m = /^(.*):(\d{1,5})$/.exec(spec);
  if (!m || !LOCAL.has(m[1]!)) return undefined;
  const p = port(String(5900 + Number(m[2])));
  return p ? { kind: "screen", port: p } : undefined;
}

/** A listening character device: `tcp:`, `telnet:` or `unix:` with `server`. `mon:` in front shares it with the monitor. */
function chardev(value: string): Endpoint | undefined {
  const [spec = "", ...opts] = value.replace(/^mon:/, "").split(",");
  if (!opts.some((o) => o === "server" || o === "server=on")) return undefined;
  if (spec.startsWith("unix:")) return { kind: "serial", path: spec.slice(5) };
  const m = /^(tcp|telnet):(.*):(\d+)$/.exec(spec);
  if (!m || !LOCAL.has(m[2]!)) return undefined;
  const p = port(m[3]!);
  return p ? { kind: "serial", port: p, ...(m[1] === "telnet" ? { telnet: true } : {}) } : undefined;
}

/** `-chardev socket,id=x,host=…,port=…,server=on` or `…,path=…,server=on`. */
function socketChardev(value: string): { id: string; endpoint: Endpoint } | undefined {
  const [backend, ...rest] = value.split(",");
  if (backend !== "socket") return undefined;
  const o = new Map(rest.map((x) => [x.split("=")[0]!, x.includes("=") ? x.slice(x.indexOf("=") + 1) : "on"]));
  if (o.get("server") !== "on") return undefined;
  const id = o.get("id") ?? "";
  if (o.has("path")) return { id, endpoint: { kind: "serial", path: o.get("path")! } };
  const p = port(o.get("port") ?? "");
  return p && LOCAL.has(o.get("host") ?? "") ? { id, endpoint: { kind: "serial", port: p, ...(o.get("telnet") === "on" ? { telnet: true } : {}) } } : undefined;
}

export function parseCommand(pid: number, command: string): QemuProcess | undefined {
  const argv = command.trim().split(/\s+/);
  const program = path.basename(argv[0] ?? "");
  if (!program.startsWith("qemu-system-")) return undefined;
  const endpoints: Endpoint[] = [];
  const chardevs = new Map<string, Endpoint>();
  const serials: string[] = [];
  let name = program.slice("qemu-system-".length);
  for (let i = 1; i < argv.length; i++) {
    const flag = argv[i]!.replace(/^--/, "-");
    const value = argv[i + 1] ?? "";
    if (flag === "-vnc") {
      const e = vnc(value);
      if (e) endpoints.push(e);
    } else if (flag === "-display" && value.startsWith("vnc=")) {
      const e = vnc(value.slice(4));
      if (e) endpoints.push(e);
    } else if (flag === "-serial" || flag === "-monitor") {
      if (flag === "-serial") serials.push(value);
    } else if (flag === "-chardev") {
      const c = socketChardev(value);
      if (c) chardevs.set(c.id, c.endpoint);
    } else if (flag === "-name") name = `${value.split(",")[0]!.replace(/^guest=/, "")} (${name})`;
  }
  for (const s of serials) {
    const e = s.startsWith("chardev:") ? chardevs.get(s.slice(8)) : chardev(s);
    if (e) endpoints.push(e);
  }
  // a socket chardev plugged into a device (virtio console, isa-serial…) is a console too
  for (const [id, e] of chardevs) {
    if (!serials.includes(`chardev:${id}`) && new RegExp(`(console|serial)[^ ]*chardev=${id.replace(/[^\w-]/g, "")}(\\b|,)`).test(command)) endpoints.push(e);
  }
  return { pid, name, command, endpoints };
}

/** `ps -axww -o pid=,command=` output. */
export function parsePs(out: string): QemuProcess[] {
  return out.split("\n").flatMap((line) => {
    const m = /^\s*(\d+)\s+(.+)$/.exec(line);
    const p = m ? parseCommand(Number(m[1]), m[2]!) : undefined;
    return p ? [p] : [];
  });
}

export const endpointKey = (pid: number, e: Endpoint) => `${pid}:${e.kind}:${e.port ?? e.path}`;

/** Remove telnet negotiation (IAC sequences) from what a telnet serial sends. Stateless: QEMU sends them in one piece at connect. */
export function stripTelnet(b: Buffer): Buffer {
  if (!b.includes(0xff)) return b;
  const out: number[] = [];
  for (let i = 0; i < b.length; i++) {
    if (b[i] !== 0xff) out.push(b[i]!);
    else if (b[i + 1] === 0xff) out.push(b[++i]!);
    else i += 2; // IAC <verb> <option>
  }
  return Buffer.from(out);
}
