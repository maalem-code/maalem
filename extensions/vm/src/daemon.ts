import { execFile } from "node:child_process";
import { readlink } from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { defineExtension, type ExtRequest } from "@maalem/ext-api";
import { z } from "zod";
import { endpointKey, parsePs, stripTelnet, type Endpoint, type QemuProcess } from "./qemu.js";

const Id = z.string().regex(/^[A-Za-z0-9-]{8,64}$/);
const MAX_LINKS = 8;
const SILENT_MS = 2 * 60 * 1000; // a page that stopped pinging is gone
const KEEP_BYTES = 100_000; // serial output shown again to a page that comes back

const exec = (file: string, args: string[]) => new Promise<string>((resolve) => execFile(file, args, { maxBuffer: 16 * 1024 * 1024, timeout: 8000 }, (_e, out) => resolve(String(out ?? ""))));

/** The working directory of a process, to resolve a relative socket path. */
async function cwdOf(pid: number): Promise<string | undefined> {
  if (process.platform === "linux") return readlink(`/proc/${pid}/cwd`).catch(() => undefined);
  return /^n(.*)$/m.exec(await exec("lsof", ["-a", "-d", "cwd", "-Fn", "-p", String(pid)]))?.[1];
}

const machines = async (): Promise<QemuProcess[]> => parsePs(await exec("ps", ["-axww", "-o", "pid=,command="]));

type Link = { sock: net.Socket; endpoint: Endpoint; reply: ExtRequest["reply"]; owner: string; kept: Buffer[]; keptBytes: number; seen: number };

/**
 * The screen (VNC) and serial consoles of QEMU machines, carried over the page's own connection to the daemon: it works wherever
 * the page does, direct WebRTC included, and opens no port. Admins only: a serial console is usually a root shell in the guest.
 * Only the local sockets a running QEMU declares on its command line can be reached.
 */
export default defineExtension({
  id: "vm",
  name: "QEMU",
  version: "0.1.0",
  description: "Preview → QEMU: screen and serial console of the machines running here (admins only).",
  activate(ctx) {
    const links = new Map<string, Link>();
    const admin = (req: ExtRequest) => {
      if (req.user.role !== "admin") throw new Error("only an admin can reach the machines' consoles");
    };
    const mine = (id: string, req: ExtRequest) => {
      const l = links.get(id);
      return l && l.owner === req.user.id ? l : undefined;
    };
    const drop = (id: string) => {
      const l = links.get(id);
      if (!l) return;
      links.delete(id);
      l.sock.destroy();
    };
    const reaper = setInterval(() => {
      for (const [id, l] of links) if (Date.now() - l.seen > SILENT_MS) drop(id);
    }, 30_000);
    reaper.unref?.();

    return {
      previews: { vm: async () => (await machines()).length > 0 },
      handlers: {
        scan: async (_d, req) => {
          admin(req);
          const list = await machines();
          req.reply("machines", {
            machines: list.map((m) => ({ pid: m.pid, name: m.name, command: m.command.slice(0, 2000), endpoints: m.endpoints.map((e) => ({ key: endpointKey(m.pid, e), kind: e.kind, at: e.port ? `127.0.0.1:${e.port}` : e.path })) })),
          });
        },
        open: async (d, req) => {
          admin(req);
          const { id, key } = z.object({ id: Id, key: z.string().max(1000) }).parse(d);
          const existing = links.get(id);
          if (existing) {
            if (existing.owner !== req.user.id) throw new Error("this console belongs to someone else");
            existing.reply = req.reply;
            existing.seen = Date.now();
            req.reply("opened", { id });
            if (existing.endpoint.kind === "serial") req.reply("data", { id, data: Buffer.concat(existing.kept).toString("base64") });
            return;
          }
          if (links.size >= MAX_LINKS) throw new Error(`at most ${MAX_LINKS} consoles are open on this machine`);
          const found = (await machines()).flatMap((m) => m.endpoints.map((e) => ({ m, e }))).find(({ m, e }) => endpointKey(m.pid, e) === key);
          if (!found) throw new Error("this machine is no longer running");
          const { e, m } = found;
          let target: net.NetConnectOpts;
          if (e.port) target = { host: "127.0.0.1", port: e.port };
          else {
            const at = path.isAbsolute(e.path!) ? e.path! : path.join((await cwdOf(m.pid)) ?? "/", e.path!);
            target = { path: at };
          }
          const sock = net.connect(target);
          const link: Link = { sock, endpoint: e, reply: req.reply, owner: req.user.id, kept: [], keptBytes: 0, seen: Date.now() };
          links.set(id, link);
          const send = (type: string, data: unknown) => {
            try {
              link.reply(type, data);
            } catch {
              /* the page is gone; the reaper closes the socket */
            }
          };
          sock.on("connect", () => send("opened", { id }));
          sock.on("data", (chunk: Buffer) => {
            const b = e.telnet ? stripTelnet(chunk) : chunk;
            if (e.kind === "serial") {
              link.kept.push(b);
              link.keptBytes += b.length;
              while (link.keptBytes > KEEP_BYTES && link.kept.length > 1) link.keptBytes -= link.kept.shift()!.length;
            }
            send("data", { id, data: b.toString("base64") });
          });
          let failure = "";
          sock.on("error", (err) => (failure = err.message));
          sock.on("close", () => {
            if (links.get(id) !== link) return;
            links.delete(id);
            send("closed", { id, error: failure });
          });
          ctx.log(`${e.kind} of QEMU ${m.pid} opened by ${req.user.name}`);
        },
        input: (d, req) => {
          admin(req);
          const { id, data } = z.object({ id: Id, data: z.string().max(100_000) }).parse(d);
          const l = mine(id, req);
          if (l) (l.seen = Date.now()), l.sock.write(Buffer.from(data, "base64"));
        },
        ping: (d, req) => {
          admin(req);
          const l = mine(z.object({ id: Id }).parse(d).id, req);
          if (l) l.seen = Date.now();
        },
        close: (d, req) => {
          admin(req);
          const { id } = z.object({ id: Id }).parse(d);
          if (mine(id, req)) drop(id);
        },
      },
      dispose() {
        clearInterval(reaper);
        for (const id of [...links.keys()]) drop(id);
      },
    };
  },
});
