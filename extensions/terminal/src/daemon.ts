import { homedir } from "node:os";
import { defineExtension, type ExtRequest } from "@maalem/ext-api";
import { z } from "zod";

const Id = z.string().regex(/^[A-Za-z0-9-]{8,64}$/);
const Size = { cols: z.number().int().min(10).max(500), rows: z.number().int().min(2).max(300) };
const MAX_TERMINALS = 8;
const KEEP_BYTES = 200_000; // what a page that comes back is shown again
const IDLE_MS = 2 * 60 * 60 * 1000;

type Pty = { write(data: string): void; resize(cols: number, rows: number): void; close(): void };
type Term = { proc: { kill(): void; exited: Promise<number> }; pty: Pty; reply: ExtRequest["reply"]; owner: string; kept: Buffer[]; keptBytes: number; last: number };

/** The environment of the shell: the daemon's, without its own credentials (same rule as the checks). */
const shellEnv = () => ({
  ...Object.fromEntries(Object.entries(process.env).filter(([k, v]) => v !== undefined && !/^(MAALEM_|GITLAB_TOKEN$|GITHUB_TOKEN$|GH_TOKEN$)/.test(k))),
  TERM: "xterm-256color",
  COLORTERM: "truecolor",
}) as Record<string, string>;

/**
 * A terminal (a shell on a pseudo-terminal) of the daemon's machine, in the Preview view, started in the session's worktree.
 * It is the user's own shell: not confined like the agents are, so only admins may open one. Output goes to the page as base64
 * (a multi-byte character can be cut between two chunks); the last bytes are kept so that a reloaded page sees the screen again.
 */
export default defineExtension({
  id: "terminal",
  name: "Terminal",
  version: "0.1.0",
  description: "Preview → Terminal: a shell in the session's worktree (admins only, not confined).",
  activate(ctx) {
    const terms = new Map<string, Term>();
    const admin = (req: ExtRequest) => {
      if (process.platform === "win32") throw new Error("the terminal is not available on Windows yet");
      if (req.user.role !== "admin") throw new Error("only an admin can open a terminal on this machine");
    };
    const mine = (id: string, req: ExtRequest) => {
      const t = terms.get(id);
      return t && t.owner === req.user.id ? t : undefined;
    };
    const send = (t: Term, type: string, data: unknown) => {
      try {
        t.reply(type, data);
      } catch {
        /* the page is gone; the terminal stays for its return */
      }
    };
    const reaper = setInterval(() => {
      for (const [id, t] of terms) if (Date.now() - t.last > IDLE_MS) (t.proc.kill(), terms.delete(id));
    }, 5 * 60 * 1000);
    reaper.unref?.();

    return {
      handlers: {
        open: (d, req) => {
          admin(req);
          const { id, session, cols, rows } = z.object({ id: Id, session: z.string().max(80).optional(), ...Size }).parse(d);
          const existing = terms.get(id);
          if (existing) {
            if (existing.owner !== req.user.id) throw new Error("this terminal belongs to someone else");
            existing.reply = req.reply; // the page came back: it gets the screen again
            existing.last = Date.now();
            existing.pty.resize(cols, rows);
            req.reply("data", { id, data: Buffer.concat(existing.kept).toString("base64"), replay: true });
            return;
          }
          if (terms.size >= MAX_TERMINALS) throw new Error(`at most ${MAX_TERMINALS} terminals are open on this machine`);
          const cwd = (session && req.sessionDirs(session)[0]) || req.repos()[0]?.path || homedir();
          const shell = process.env.SHELL || "/bin/sh";
          const t: Term = { proc: undefined as never, pty: undefined as never, reply: req.reply, owner: req.user.id, kept: [], keptBytes: 0, last: Date.now() };
          const proc = Bun.spawn([shell], {
            cwd,
            env: shellEnv(),
            terminal: {
              cols,
              rows,
              data(_term: unknown, bytes: Uint8Array) {
                const b = Buffer.from(bytes);
                t.kept.push(b);
                t.keptBytes += b.length;
                while (t.keptBytes > KEEP_BYTES && t.kept.length > 1) t.keptBytes -= t.kept.shift()!.length;
                send(t, "data", { id, data: b.toString("base64") });
              },
            },
          } as never) as unknown as Term["proc"] & { terminal: Pty };
          t.proc = proc;
          t.pty = proc.terminal;
          terms.set(id, t);
          ctx.log(`terminal ${id} opened in ${cwd} by ${req.user.name}`);
          void proc.exited.then((code) => {
            send(t, "exit", { id, code });
            if (terms.get(id) === t) terms.delete(id);
          });
        },
        input: (d, req) => {
          admin(req);
          const { id, data } = z.object({ id: Id, data: z.string().max(100_000) }).parse(d);
          const t = mine(id, req);
          if (!t) return;
          t.last = Date.now();
          t.pty.write(data);
        },
        resize: (d, req) => {
          admin(req);
          const { id, cols, rows } = z.object({ id: Id, ...Size }).parse(d);
          mine(id, req)?.pty.resize(cols, rows);
        },
        close: (d, req) => {
          admin(req);
          const { id } = z.object({ id: Id }).parse(d);
          const t = mine(id, req);
          if (!t) return;
          terms.delete(id);
          t.proc.kill();
        },
      },
      dispose() {
        clearInterval(reaper);
        for (const t of terms.values()) t.proc.kill();
        terms.clear();
      },
    };
  },
});
