import { copyFile, mkdir, open, readdir, readFile, realpath, stat } from "node:fs/promises";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import type { ExternalConversation, ExternalSession } from "@maalem/protocol";
import { LiveTranscript } from "./transcript.js";

/** Where Claude Code keeps its state (`CLAUDE_CONFIG_DIR` when set). */
export const claudeDir = () => process.env.CLAUDE_CONFIG_DIR || path.join(homedir(), ".claude");

/** Claude Code names a project's folder after its working directory: every character that is not a letter or a digit becomes "-". */
export const projectDirName = (cwd: string) => cwd.replace(/[^A-Za-z0-9]/g, "-");

const ID = /^[A-Za-z0-9._-]{1,100}$/;
const clip = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);

/** The text of a transcript message (a string, or text blocks); tool calls and tags added by the CLI are not text. */
function textOf(message: unknown): string {
  const c = (message as { content?: unknown } | undefined)?.content;
  const raw = typeof c === "string" ? c : Array.isArray(c) ? c.map((b) => (b && typeof b === "object" && (b as { type?: string }).type === "text" ? String((b as { text?: unknown }).text ?? "") : "")).join("\n") : "";
  return raw.trim();
}
/** CLI bookkeeping that is not something the person said (`<local-command-caveat>`, `<command-name>`…). */
const isTagged = (t: string) => /^<[a-z-]+>/.test(t);

interface Scan {
  cwd?: string;
  at?: string;
  branch?: string;
  title?: string;
  firstPrompt?: string;
  firstTs?: number;
  cost?: number;
  remote: boolean;
}
const cache = new Map<string, { key: string; scan: Scan; ino: number; offset: number }>();

/** Reads what the list needs from one transcript. Lines are cheap-filtered before JSON.parse: transcripts reach tens of MB. */
async function scanFile(file: string, key: string): Promise<Scan> {
  const hit = cache.get(file);
  if (hit?.key === key) return hit.scan;
  // a transcript only grows: go on from where the last reading stopped, at the end of a line
  const fh = await open(file, "r");
  let text: string;
  let grown = false;
  let offset = 0;
  const st = await fh.stat();
  try {
    grown = !!hit && hit.ino === st.ino && st.size >= hit.offset;
    offset = grown ? hit!.offset : 0;
    const buf = Buffer.alloc(st.size - offset);
    const { bytesRead } = await fh.read(buf, 0, buf.length, offset);
    const end = buf.lastIndexOf(10, bytesRead - 1) + 1;
    text = buf.toString("utf8", 0, end);
    offset += end;
  } finally {
    await fh.close();
  }
  const scan: Scan = grown ? { ...hit!.scan } : { remote: false };
  for (const line of text.split("\n")) {
    if (!line) continue;
    const b = /"gitBranch":"([^"\\]+)"/.exec(line.slice(-600)); // the branch it is on now, not the one it began on
    if (b) scan.branch = b[1];
    const c = /"cwd":("(?:[^"\\]|\\.)*")/.exec(line.slice(-2000));
    if (c && !line.includes('"isSidechain":true')) scan.at = JSON.parse(c[1]!) as string;
    if (line.startsWith('{"type":"ai-title"') || line.startsWith('{"type":"custom-title"')) {
      try {
        const j = JSON.parse(line) as { aiTitle?: string; customTitle?: string };
        scan.title = j.customTitle || j.aiTitle || scan.title;
      } catch {}
    } else if (line.startsWith('{"type":"cost-state"')) {
      try { scan.cost = Number((JSON.parse(line) as { totalCostUSD?: number }).totalCostUSD) || 0; } catch {}
    } else if (line.startsWith('{"type":"bridge-session"')) {
      scan.remote = true;
    } else if ((scan.cwd === undefined || scan.firstPrompt === undefined) && line.includes('"cwd"')) {
      try {
        const j = JSON.parse(line) as { type?: string; cwd?: string; gitBranch?: string; timestamp?: string; message?: unknown };
        scan.cwd ??= j.cwd;
        scan.branch ??= j.gitBranch;
        if (scan.firstTs === undefined && j.timestamp) scan.firstTs = Date.parse(j.timestamp) || undefined;
        if (j.type === "user" && scan.firstPrompt === undefined) {
          const t = textOf(j.message);
          if (t && !isTagged(t)) scan.firstPrompt = clip(t.replace(/\s+/g, " "), 160);
        }
      } catch {}
    }
  }
  cache.set(file, { key, scan, ino: st.ino, offset });
  return scan;
}

/**
 * The files that hold a session, by id. Importing copies the transcript under the same id, and the copy stays after the Maalem session is
 * deleted: the original is the one in the folder of the directory the session began in (a copy tells the same beginning, elsewhere).
 */
async function originals(root: string, only?: string, since = 0): Promise<Map<string, { file: string; mtime: number; key: string; scan: Scan }>> {
  const base = path.join(root, "projects");
  const found = new Map<string, { file: string; dir: string; mtime: number; size: number }[]>();
  for (const dir of await readdir(base).catch(() => [] as string[])) {
    const names = only ? [`${only}.jsonl`] : await readdir(path.join(base, dir)).catch(() => [] as string[]);
    for (const n of names) {
      const id = n.slice(0, -6);
      if (!n.endsWith(".jsonl") || !ID.test(id)) continue;
      const file = path.join(base, dir, n);
      const st = await stat(file).catch(() => undefined);
      if (st?.isFile()) found.set(id, [...(found.get(id) ?? []), { file, dir, mtime: st.mtimeMs, size: st.size }]);
    }
  }
  const out = new Map<string, { file: string; mtime: number; key: string; scan: Scan }>();
  for (const [id, files] of found) {
    if (!files.some((f) => f.mtime >= since)) continue;
    let best: { file: string; mtime: number; key: string; scan: Scan } | undefined;
    for (const f of files.sort((a, b) => b.mtime - a.mtime)) {
      const key = `${f.mtime}:${f.size}`;
      const scan = await scanFile(f.file, key).catch(() => undefined);
      if (!scan) continue;
      const it = { file: f.file, mtime: f.mtime, key, scan };
      best ??= it;
      if (scan.cwd && projectDirName(scan.cwd) === f.dir) { best = it; break; }
    }
    if (best && best.mtime >= since) out.set(id, best);
  }
  return out;
}
async function find(root: string, id: string): Promise<string | undefined> {
  if (!ID.test(id)) throw new Error("invalid session id");
  return (await originals(root, id)).get(id)?.file;
}

/** Claude Code's own session history, read from its folder. Read-only, except `prepare`, which writes a copy for the new session. */
export function claudeHistory(root: () => string = claudeDir) {
  const live = new Map<string, LiveTranscript>();
  const where = new Map<string, { file: string; at: number }>();
  return {
    async list(since = 0): Promise<ExternalSession[]> {
      const out: ExternalSession[] = [];
      for (const [id, { file, mtime, scan: sc }] of await originals(root(), undefined, since)) {
        if (!sc.cwd) continue; // nothing was ever said in it
        out.push({
          id,
          cwd: sc.cwd,
          ...(sc.at && sc.at !== sc.cwd ? { at: sc.at } : {}),
          title: sc.title || sc.firstPrompt || "(sans titre)",
          ...(sc.firstPrompt ? { firstPrompt: sc.firstPrompt } : {}),
          ...(sc.branch ? { branch: sc.branch } : {}),
          startedAt: sc.firstTs ?? Math.round((await stat(file)).birthtimeMs),
          updatedAt: Math.round(mtime),
          ...(sc.cost ? { costUsd: sc.cost } : {}),
          ...(sc.remote ? { remote: true } : {}),
        });
      }
      return out.sort((a, b) => b.updatedAt - a.updatedAt);
    },

    async open(id: string, cursor?: string, all?: boolean): Promise<ExternalConversation> {
      // asked every few seconds while it is followed: which file it is hardly changes, looking once a minute is enough
      const known = where.get(id);
      const fresh = known && Date.now() - known.at < 60_000 && existsSync(known.file);
      const file = fresh ? known.file : await find(root(), id);
      if (file && !fresh) where.set(id, { file, at: Date.now() });
      if (!file) throw new Error("that Claude Code session no longer exists on this machine");
      const t = live.get(file) ?? new LiveTranscript(file);
      live.delete(file);
      live.set(file, t); // the last few looked at stay in memory
      if (live.size > 4) live.delete(live.keys().next().value!);
      return t.read(cursor, all);
    },

    continueCommand(id: string, cwd: string): string {
      const quoted = (v: string) => `'${v.replaceAll("'", "'\\''")}'`;
      const own = process.env.CLAUDE_CONFIG_DIR ? `CLAUDE_CONFIG_DIR=${quoted(process.env.CLAUDE_CONFIG_DIR)} ` : "";
      return `cd ${quoted(cwd)} && ${own}claude --resume ${quoted(id)}`;
    },

    async prepare(id: string, cwd: string): Promise<string> {
      const from = await find(root(), id);
      if (!from) throw new Error("that Claude Code session no longer exists on this machine");
      // Claude Code looks a session up in the folder of the working directory it is resumed in: give the new one a copy, never move the original.
      const dir = path.join(root(), "projects", projectDirName(await realpath(cwd)));
      await mkdir(dir, { recursive: true });
      const to = path.join(dir, `${id}.jsonl`);
      if (!existsSync(to)) await copyFile(from, to);
      return id;
    },

    async digest(id: string): Promise<string> {
      const file = await find(root(), id);
      if (!file) throw new Error("that Claude Code session no longer exists on this machine");
      const sc = await scanFile(file, "digest").catch(() => ({ remote: false }) as Scan);
      const turns: string[] = [];
      for (const line of (await readFile(file, "utf8")).split("\n")) {
        if (!line.startsWith('{"type":"user"') && !line.startsWith('{"type":"assistant"')) continue;
        try {
          const j = JSON.parse(line) as { type: string; isSidechain?: boolean; message?: unknown };
          if (j.isSidechain) continue;
          const t = textOf(j.message);
          if (t && !isTagged(t)) turns.push(`${j.type === "user" ? "Person" : "Agent"}: ${clip(t.replace(/\s+/g, " "), 700)}`);
        } catch {}
      }
      return [`Title: ${sc.title ?? sc.firstPrompt ?? "(untitled)"}`, sc.firstPrompt ? `First request: ${sc.firstPrompt}` : "", sc.cwd ? `Folder: ${sc.cwd}` : "", "Last exchanges:", ...turns.slice(-6)].filter(Boolean).join("\n");
    },
  };
}
