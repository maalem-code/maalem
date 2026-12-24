import { chmod, copyFile, mkdir, open, readdir, readFile, realpath, rename, rm, rmdir, stat, truncate, utimes } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { constants, createReadStream, createWriteStream, existsSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { EXTERNAL_ID, type ExternalConversation, type ExternalSession } from "@maalem/protocol";
import { eachLine, isRuntime, LiveTranscript } from "./transcript.js";

/** Where Claude Code keeps its state (`CLAUDE_CONFIG_DIR` when set). */
export const claudeDir = () => process.env.CLAUDE_CONFIG_DIR || path.join(homedir(), ".claude");

/** Claude Code names a project's folder after its working directory: every character that is not a letter or a digit becomes "-" (an accent is one character, however the Mac's disk writes it). */
export const projectDirName = (cwd: string) => (process.platform === "darwin" ? cwd.normalize("NFC") : cwd).replace(/[^A-Za-z0-9]/g, "-");

const text = (v: unknown) => (typeof v === "string" && v ? v : undefined);
const clip = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);

/** The text of a transcript message (a string, or text blocks); tool calls and tags added by the CLI are not text. */
function textOf(message: unknown): string {
  const c = (message as { content?: unknown } | undefined)?.content;
  const raw = typeof c === "string" ? c : Array.isArray(c) ? c.map((b) => (b && typeof b === "object" && (b as { type?: string }).type === "text" ? (text((b as { text?: unknown }).text) ?? "") : "")).join("\n") : "";
  return raw.trim();
}

interface Scan {
  cwd?: string;
  at?: string;
  branch?: string;
  title?: string;
  /** The person gave the title: the agent's own do not replace it. */
  named?: boolean;
  /** Made by `prepare`, from the session of that id. */
  copyOf?: string;
  firstPrompt?: string;
  firstTs?: number;
  cost?: number;
  remote: boolean;
}
interface Found {
  file: string;
  mtime: number;
  size: number;
  scan: Scan;
  /** The agent's own, not a copy made for a Maalem session. */
  original: boolean;
}
const cache = new Map<string, { key: string; scan: Scan; ino: number; offset: number }>();

/** Reads what the list needs from one transcript, a line at a time (some are larger than a gigabyte), each cheap-filtered before JSON.parse. */
async function scanFile(file: string, key: string): Promise<Scan> {
  const hit = cache.get(file);
  if (hit?.key === key) return hit.scan;
  // a transcript only grows: go on from where the last reading stopped, at the end of a line
  const fh = await open(file, "r");
  try {
    const st = await fh.stat();
    const grown = !!hit && hit.ino === st.ino && st.size >= hit.offset;
    const scan: Scan = grown ? { ...hit.scan } : { remote: false };
    const offset = await eachLine(fh, grown ? hit.offset : 0, st.size, (l) => scanLine(scan, l));
    cache.set(file, { key, scan, ino: st.ino, offset });
    return scan;
  } finally {
    await fh.close();
  }
}

/** The first line of a copy made for a Maalem session. Claude Code passes over the kinds of line it does not know. */
const COPY_OF = '{"type":"maalem-copy"';

function scanLine(scan: Scan, line: string): void {
  if (!line) return;
  const b = /"gitBranch":"([^"\\]+)"/.exec(line.slice(-600)); // the branch it is on now, not the one it began on
  if (b && b[1] !== scan.branch) scan.branch = b[1]; // the same one again would only keep this line in memory
  // the last one: a tool may have been given a `cwd` of its own, before it on the line
  const c = [...line.slice(-2000).matchAll(/"cwd":("(?:[^"\\]|\\.)*")/g)].pop();
  if (c && !line.includes('"isSidechain":true')) try { scan.at = JSON.parse(c[1]!) as string; } catch {} // a damaged line costs that line only
  if (line.startsWith('{"type":"ai-title"') || line.startsWith('{"type":"custom-title"')) {
    try {
      const j = JSON.parse(line) as { aiTitle?: unknown; customTitle?: unknown };
      if (text(j.customTitle)) [scan.title, scan.named] = [text(j.customTitle), true];
      else if (!scan.named) scan.title = text(j.aiTitle) ?? scan.title;
    } catch {}
  } else if (line.startsWith(COPY_OF)) {
    try { scan.copyOf = text((JSON.parse(line) as { of?: unknown }).of); } catch {}
  } else if (line.startsWith('{"type":"cost-state"')) {
    try { scan.cost = Number((JSON.parse(line) as { totalCostUSD?: number }).totalCostUSD) || 0; } catch {}
  } else if (line.startsWith('{"type":"bridge-session"')) {
    scan.remote = true;
  } else if ((scan.cwd === undefined || scan.firstPrompt === undefined) && line.includes('"cwd"')) {
    try {
      const j = JSON.parse(line) as { type?: string; cwd?: unknown; gitBranch?: unknown; timestamp?: unknown; message?: unknown };
      scan.cwd ??= text(j.cwd);
      scan.branch ??= text(j.gitBranch);
      if (scan.firstTs === undefined && text(j.timestamp)) scan.firstTs = Date.parse(text(j.timestamp)!) || undefined;
      if (j.type === "user" && scan.firstPrompt === undefined) {
        const t = textOf(j.message);
        if (t && !isRuntime(t)) scan.firstPrompt = clip(t.replace(/\s+/g, " "), 160);
      }
    } catch {}
  }
}

/**
 * The project folders `prepare` writes to: those of Maalem's worktrees (`.maalem-worktrees/<repository>/<id>`) and of its sessions over several
 * repositories (`sessions/<id>`). Told by the name, so that the copies made by earlier versions are known too.
 */
const isOurs = (dir: string) => /--maalem-worktrees-|-sessions-[0-9a-f]{8}$/.test(dir);

/**
 * The files that hold a session, by id. A copy made for a Maalem session has an id of its own and says what it was made from; it is left out
 * while that one is there. Earlier versions copied under the same id, and the copy stays after the Maalem session is deleted: the original is the one in the folder of the directory the session began in (a copy tells the same beginning, elsewhere), or, when
 * that folder has another name than expected (a link in the path), one that is not where Maalem puts its copies.
 */
async function originals(root: string, only?: string, since = 0): Promise<Map<string, Found>> {
  const base = path.join(root, "projects");
  const found = new Map<string, { file: string; dir: string; mtime: number; size: number }[]>();
  for (const dir of await readdir(base).catch(() => [] as string[])) {
    const names = only ? [`${only}.jsonl`] : await readdir(path.join(base, dir)).catch(() => [] as string[]);
    for (const n of names) {
      const id = n.slice(0, -6);
      if (!n.endsWith(".jsonl") || !EXTERNAL_ID.test(id)) continue;
      const file = path.join(base, dir, n);
      const st = await stat(file).catch(() => undefined);
      if (st?.isFile()) found.set(id, [...(found.get(id) ?? []), { file, dir, mtime: st.mtimeMs, size: st.size }]);
    }
  }
  const out = new Map<string, Found>();
  for (const [id, files] of found) {
    if (!files.some((f) => f.mtime >= since)) continue;
    let best: (Found & { rank: number }) | undefined;
    for (const f of files.sort((a, b) => b.mtime - a.mtime)) {
      const scan = await scanFile(f.file, `${f.mtime}:${f.size}`).catch(() => undefined);
      if (!scan) continue;
      // one that holds no conversation is nobody's original
      const rank = !scan.cwd ? 0 : projectDirName(scan.cwd) === f.dir ? 3 : isOurs(f.dir) ? 1 : 2;
      if (!best || rank > best.rank) best = { file: f.file, mtime: f.mtime, size: f.size, scan, original: rank > 1 && !scan.copyOf, rank };
      if (rank === 3) break;
    }
    const from = best?.scan.copyOf;
    if (!only && from && found.get(from)?.some((f) => !isOurs(f.dir))) continue;
    if (best && best.mtime >= since) out.set(id, best);
  }
  return out;
}

/** What `keep` puts in the folder it is given: the transcript, dated as the one it was taken from. */
const keptFile = (dir: string) => path.join(dir, "transcript.jsonl");

/** The transcript to read: the original, else the copy kept in `kept`, else another copy (one made for a Maalem session, which may tell another end). */
async function find(root: string, id: string, kept?: string): Promise<(Found & { isKept?: boolean }) | undefined> {
  if (!EXTERNAL_ID.test(id)) throw new Error("invalid session id");
  const best = (await originals(root, id)).get(id);
  if (best?.original || !kept) return best;
  const file = keptFile(kept);
  const st = await stat(file).catch(() => undefined);
  if (!st) return best;
  return { file, mtime: st.mtimeMs, size: st.size, scan: await scanFile(file, `${st.mtimeMs}:${st.size}`), original: false, isKept: true };
}

function describe(id: string, f: Found): ExternalSession | undefined {
  const sc = f.scan;
  if (!sc.cwd) return undefined; // nothing was ever said in it
  return {
    id,
    cwd: sc.cwd,
    ...(sc.at && sc.at !== sc.cwd ? { at: sc.at } : {}),
    title: sc.title || sc.firstPrompt || "(sans titre)",
    ...(sc.firstPrompt ? { firstPrompt: sc.firstPrompt } : {}),
    ...(sc.branch ? { branch: sc.branch } : {}),
    startedAt: sc.firstTs ?? Math.round(f.mtime),
    updatedAt: Math.round(f.mtime),
    size: f.size,
    ...(sc.cost ? { costUsd: sc.cost } : {}),
    ...(sc.remote ? { remote: true } : {}),
    ...(sc.copyOf ? { copyOf: sc.copyOf } : {}),
  };
}

const EDGE = 64 * 1024;
/** `length` bytes from `at`. */
async function bytes(file: string, at: number, length: number): Promise<Buffer> {
  const fh = await open(file, "r");
  try {
    const buf = Buffer.alloc(length);
    return buf.subarray(0, (await fh.read(buf, 0, length, at)).bytesRead);
  } finally {
    await fh.close();
  }
}
/** Where the last complete line of a transcript ends: what comes after is still being written, or was cut. */
async function completeSize(file: string): Promise<number> {
  for (let end = (await stat(file)).size; end > 0; ) {
    const from = Math.max(0, end - EDGE);
    const nl = (await bytes(file, from, end - from)).lastIndexOf(10);
    if (nl >= 0) return from + nl + 1;
    end = from;
  }
  return 0;
}
/** Do both files begin with the same `size` bytes? Told by the two ends of that part: a transcript is only ever added to, and may be huge. */
async function sameStart(a: string, b: string, size: number): Promise<boolean> {
  const n = Math.min(EDGE, size);
  for (const at of [0, size - n]) if (!(await bytes(a, at, n)).equals(await bytes(b, at, n))) return false;
  return true;
}
const flush = async (file: string) => {
  const fh = await open(file, "r+");
  await fh.sync().finally(() => fh.close());
};

/** Copies a transcript up to its last complete line. `to` is replaced at once when the copy is whole and `accept` did not refuse it, never written in part. */
async function copyTranscript(from: string, to: string, date: Date, accept?: (copy: string) => Promise<void>): Promise<void> {
  const tmp = `${to}.tmp`;
  await rm(tmp, { force: true }); // of a copy that was interrupted
  try {
    await copyFile(from, tmp, constants.COPYFILE_FICLONE); // takes no room where the file system can share it
    await chmod(tmp, 0o600);
    const end = await completeSize(tmp);
    if (!end) throw new Error("this session's transcript is empty");
    if (end < (await stat(tmp)).size) await truncate(tmp, end);
    await flush(tmp);
    await utimes(tmp, date, date);
    await accept?.(tmp);
    await rename(tmp, to);
    const read = cache.get(tmp); // it was read to be accepted: no need to do it again
    if (read) cache.set(to, read);
  } catch (e) {
    await rm(tmp, { force: true }).catch(() => {});
    throw e;
  } finally {
    cache.delete(tmp);
  }
}

/**
 * Writes the transcript `from` as session `to.id`. Claude Code looks a session up by its id in all its folders: under the same one, it could go
 * on writing in the original, or no longer find it. Left out: the worktree of its own the session was in, where it would go back to work
 * instead of the folder it is given.
 */
async function forkTranscript(from: { id: string; file: string }, to: { id: string; file: string }): Promise<void> {
  const end = await completeSize(from.file);
  if (!end) throw new Error("this session's transcript is empty");
  const [was, is] = [from.id, to.id].map((id) => `"sessionId":${JSON.stringify(id)}`) as [string, string];
  const lines = (b: Buffer) => b.toString("utf8").replaceAll(was, is).replace(/^\{"type":"worktree-state"[^\n]*\n/gm, "");
  let held: Buffer[] = [Buffer.from(`${COPY_OF},"of":${JSON.stringify(from.id)}}\n`)];
  const rewrite = new Transform({
    transform(chunk: Buffer, _enc, done) {
      const nl = chunk.lastIndexOf(10);
      if (nl < 0) return held.push(chunk), done();
      const whole = Buffer.concat([...held, chunk.subarray(0, nl + 1)]);
      held = [Buffer.from(chunk.subarray(nl + 1))];
      done(null, lines(whole));
    },
  });
  const tmp = `${to.file}.tmp`;
  try {
    await pipeline(createReadStream(from.file, { end: end - 1, highWaterMark: 4 * 1024 * 1024 }), rewrite, createWriteStream(tmp, { mode: 0o600 }));
    await flush(tmp);
    await rename(tmp, to.file);
  } catch (e) {
    await rm(tmp, { force: true }).catch(() => {});
    throw e;
  }
}

/**
 * Brings the copy `to` up to `from`: only what was added when the original grew, all of it when it was written anew. A new version takes the
 * place of the copy only once it is known to hold a conversation; when it holds less, the former copy stays beside it (`before-<date>.jsonl`),
 * for a person to find: what is read and resumed is always the last state the agent had.
 */
async function follow(from: string, to: string): Promise<void> {
  const mtime = new Date(Math.round((await stat(from)).mtimeMs)); // before reading: what is added meanwhile makes the original look newer, and is taken the next time
  const have = (await stat(to).catch(() => undefined))?.size ?? 0;
  const end = await completeSize(from);
  const both = Math.min(have, end);
  if (!have || !(await sameStart(from, to, both)))
    return copyTranscript(from, to, mtime, async (copy) => {
      const st = await stat(copy);
      if (!(await scanFile(copy, `${st.mtimeMs}:${st.size}`)).cwd) throw new Error("nothing was said in this session yet");
      if (st.size >= have) return;
      const before = path.join(path.dirname(to), `before-${Date.now()}.jsonl`);
      await copyFile(to, before, constants.COPYFILE_FICLONE | constants.COPYFILE_EXCL);
      await flush(before);
    });
  // an original that only lost its end leaves the copy as it is: it holds more
  if (end > have) {
    try {
      // an interruption leaves the beginning of what was missing: the readers stop at the last complete line, and the next time goes on from there
      await pipeline(createReadStream(from, { start: have, end: end - 1 }), createWriteStream(to, { flags: "a" }));
      await flush(to);
    } catch (e) {
      await truncate(to, have).catch(() => {});
      throw e;
    }
  }
  await utimes(to, mtime, mtime);
}

const GONE = "that Claude Code session no longer exists on this machine";

/**
 * Claude Code's own session history, read from its folder. Read-only, except `prepare` (and `discard`), which writes a copy for the new
 * session under an id of its own, and `restore`, which puts back a transcript that is gone.
 */
export function claudeHistory(root: () => string = claudeDir) {
  const live = new Map<string, LiveTranscript>();
  const where = new Map<string, { file: string; at: number }>();
  return {
    async list(since = 0): Promise<ExternalSession[]> {
      const out: ExternalSession[] = [];
      for (const [id, f] of await originals(root(), undefined, since)) {
        const s = describe(id, f);
        if (!s) continue;
        const born = f.scan.firstTs ? undefined : await stat(f.file).catch(() => undefined); // it may be deleted meanwhile
        out.push({ ...s, ...(born ? { startedAt: Math.round(born.birthtimeMs) } : {}), ...(f.original ? {} : { gone: true }) });
      }
      return out.sort((a, b) => b.updatedAt - a.updatedAt);
    },

    async open(id: string, cursor?: string, all?: boolean, kept?: string): Promise<ExternalConversation> {
      // asked every few seconds while it is followed: which file it is hardly changes, looking once a minute is enough. Not for a first reading,
      // which must be of the file `prepare` would take
      const key = `${id}\0${kept ?? ""}`;
      const known = cursor ? where.get(key) : undefined;
      const fresh = known && Date.now() - known.at < 60_000 && existsSync(known.file);
      const file = fresh ? known.file : (await find(root(), id, kept))?.file;
      if (!file) throw new Error(GONE);
      if (!fresh) where.set(key, { file, at: Date.now() });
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

    async prepare(id: string, cwd: string, kept?: string): Promise<string> {
      const from = await find(root(), id, kept);
      if (!from) throw new Error(GONE);
      // Claude Code looks a session up in the folder of the working directory it is resumed in: give the new one a copy, never move the original.
      const dir = path.join(root(), "projects", projectDirName(await realpath(cwd)));
      await mkdir(dir, { recursive: true });
      const copy = randomUUID();
      await forkTranscript({ id, file: from.file }, { id: copy, file: path.join(dir, `${copy}.jsonl`) }).catch(async (e) => {
        await rmdir(dir).catch(() => {}); // only when nothing else is in it
        throw e;
      });
      return copy;
    },

    async discard(id: string, cwd: string): Promise<void> {
      if (!EXTERNAL_ID.test(id)) throw new Error("invalid session id");
      const dir = path.join(root(), "projects", projectDirName(await realpath(cwd)));
      const file = path.join(dir, `${id}.jsonl`);
      const st = await stat(file).catch(() => undefined);
      if (!st) return void (await rmdir(dir).catch(() => {}));
      const scan = await scanFile(file, `${st.mtimeMs}:${st.size}`);
      if (!scan.cwd || projectDirName(scan.cwd) === path.basename(dir)) return; // the session began in that folder: this is the original
      await rm(file);
      await rmdir(dir).catch(() => {}); // only when nothing else is in it
    },

    async keep(id: string, dir: string): Promise<ExternalSession> {
      const from = await find(root(), id, dir);
      if (!from) throw new Error(GONE);
      const file = keptFile(dir);
      if (!from.isKept) await follow(from.file, file);
      const st = await stat(file);
      const s = describe(id, { file, mtime: st.mtimeMs, size: st.size, original: false, scan: await scanFile(file, `${st.mtimeMs}:${st.size}`) });
      if (!s) throw new Error("nothing was said in this session yet");
      return s;
    },

    async restore(id: string, dir: string): Promise<void> {
      const from = await find(root(), id, dir);
      if (from?.original) return; // still there
      if (!from?.isKept) throw new Error("the kept copy of this session is gone");
      if (!from.scan.cwd) throw new Error("the folder this session began in is not known");
      const home = path.join(root(), "projects", projectDirName(from.scan.cwd));
      const to = path.join(home, `${id}.jsonl`);
      if (existsSync(to)) throw new Error("Claude Code already has a transcript of that name, which could not be read: it is left as it is");
      await mkdir(home, { recursive: true });
      await copyTranscript(from.file, to, new Date());
    },

    async digest(id: string, kept?: string): Promise<string> {
      const from = await find(root(), id, kept);
      if (!from) throw new Error(GONE);
      const sc = from.scan;
      const turns: string[] = [];
      const fh = await open(from.file, "r");
      try {
        await eachLine(fh, 0, (await fh.stat()).size, (line) => {
          if (!line.includes('"type":"user"') && !line.includes('"type":"assistant"')) return;
          try {
            const j = JSON.parse(line) as { type: string; isMeta?: boolean; isCompactSummary?: boolean; isSidechain?: boolean; message?: unknown };
            if ((j.type !== "user" && j.type !== "assistant") || j.isSidechain || j.isMeta || j.isCompactSummary) return;
            const t = textOf(j.message);
            if (t && !isRuntime(t)) turns.push(`${j.type === "user" ? "Person" : "Agent"}: ${clip(t.replace(/\s+/g, " "), 700)}`);
            if (turns.length > 6) turns.shift();
          } catch {}
        });
      } finally {
        await fh.close();
      }
      return [`Title: ${sc.title ?? sc.firstPrompt ?? "(untitled)"}`, sc.firstPrompt ? `First request: ${sc.firstPrompt}` : "", sc.cwd ? `Folder: ${sc.cwd}` : "", "Last exchanges:", ...turns].filter(Boolean).join("\n");
    },
  };
}
