import { copyFile, mkdir, readdir, readFile, realpath, stat } from "node:fs/promises";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import type { ExternalSession } from "@maalem/protocol";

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
  branch?: string;
  title?: string;
  firstPrompt?: string;
  firstTs?: number;
  cost?: number;
  remote: boolean;
}
const cache = new Map<string, { key: string; scan: Scan }>();

/** Reads what the list needs from one transcript. Lines are cheap-filtered before JSON.parse: transcripts reach tens of MB. */
async function scanFile(file: string, key: string): Promise<Scan> {
  const hit = cache.get(file);
  if (hit?.key === key) return hit.scan;
  const scan: Scan = { remote: false };
  const text = await readFile(file, "utf8");
  for (const line of text.split("\n")) {
    if (!line) continue;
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
  cache.set(file, { key, scan });
  return scan;
}

async function find(root: string, id: string): Promise<string | undefined> {
  if (!ID.test(id)) throw new Error("invalid session id");
  for (const d of await readdir(path.join(root, "projects")).catch(() => [] as string[])) {
    const f = path.join(root, "projects", d, `${id}.jsonl`);
    if (existsSync(f)) return f;
  }
  return undefined;
}

/** Claude Code's own session history, read from its folder. Read-only, except `prepare`, which writes a copy for the new session. */
export function claudeHistory(root: () => string = claudeDir) {
  return {
    async list(): Promise<ExternalSession[]> {
      const base = path.join(root(), "projects");
      const out: ExternalSession[] = [];
      for (const d of await readdir(base).catch(() => [] as string[])) {
        for (const f of await readdir(path.join(base, d)).catch(() => [] as string[])) {
          if (!f.endsWith(".jsonl")) continue;
          const id = f.slice(0, -6);
          if (!ID.test(id)) continue;
          const file = path.join(base, d, f);
          const st = await stat(file).catch(() => undefined);
          if (!st?.isFile()) continue;
          const sc = await scanFile(file, `${st.mtimeMs}:${st.size}`).catch(() => undefined);
          if (!sc?.cwd) continue; // nothing was ever said in it
          out.push({
            id,
            cwd: sc.cwd,
            title: sc.title || sc.firstPrompt || "(sans titre)",
            ...(sc.firstPrompt ? { firstPrompt: sc.firstPrompt } : {}),
            ...(sc.branch ? { branch: sc.branch } : {}),
            startedAt: sc.firstTs ?? Math.round(st.birthtimeMs),
            updatedAt: Math.round(st.mtimeMs),
            ...(sc.cost ? { costUsd: sc.cost } : {}),
            ...(sc.remote ? { remote: true } : {}),
          });
        }
      }
      return out.sort((a, b) => b.updatedAt - a.updatedAt);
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
