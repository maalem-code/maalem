import { randomUUID } from "node:crypto";
import { open, type FileHandle } from "node:fs/promises";
import path from "node:path";
import type { ExternalConversation, SessionEvent } from "@maalem/protocol";

/** What a reader needs of a long tool result; the transcript keeps the whole. */
const CLIP = 4000;
const clip = (t: string, n = CLIP) => (t.length > n ? `${t.slice(0, n)}…` : t);
type Block = { type?: string; text?: unknown; id?: string; name?: string; input?: Record<string, unknown>; tool_use_id?: string; content?: unknown; is_error?: boolean };
const textOf = (c: unknown): string => (typeof c === "string" ? c : Array.isArray(c) ? (c as Block[]).map((b) => (b?.type === "text" ? str(b.text) : "")).filter(Boolean).join("\n") : "");
/** Written by the runtime in the person's place. Any other tag is theirs: people do begin a prompt with `<context>`. */
export const isRuntime = (t: string) => /^<(?:command-|local-command-|bash-|task-notification|teammate-message|agent-message|cross-session-message|system-reminder|user-prompt-submit-hook)/.test(t);
/** What the person typed: not the reminders and command tags the runtime adds. */
const said = (t: string) => {
  const own = t.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, "").trim();
  return isRuntime(own) ? "" : own;
};
const KIND: Record<string, string> = { Bash: "execute", Read: "read", Edit: "edit", Write: "edit", MultiEdit: "edit", NotebookEdit: "edit", Grep: "search", Glob: "search", WebFetch: "fetch", WebSearch: "fetch", Agent: "think", Task: "think" };
const str = (v: unknown) => (typeof v === "string" ? v : "");

const CHUNK = 4 * 1024 * 1024;
/** A longer line is passed over: no message is that long, and a transcript of more than a gigabyte must never be held whole. */
const MAX_LINE = 64 * 1024 * 1024;

/** Hands over the complete lines of a file between two offsets, one at a time and without holding the rest. Returns where the last complete line ended. */
export async function eachLine(fh: FileHandle, from: number, size: number, line: (l: string) => void): Promise<number> {
  const chunk = Buffer.allocUnsafe(Math.min(CHUNK, Math.max(size - from, 1)));
  let end = from;
  let held: Buffer[] = []; // the beginning of a line that goes on in the next chunk
  let heldBytes = 0;
  for (let at = from; at < size; ) {
    const { bytesRead } = await fh.read(chunk, 0, Math.min(chunk.length, size - at), at);
    if (!bytesRead) break;
    const got = chunk.subarray(0, bytesRead);
    let start = 0;
    for (let nl = got.indexOf(10); nl >= 0; nl = got.indexOf(10, start)) {
      const piece = got.subarray(start, nl);
      if (heldBytes + piece.length <= MAX_LINE) line((held.length ? Buffer.concat([...held, piece]) : piece).toString("utf8"));
      held = [];
      heldBytes = 0;
      start = nl + 1;
      end = at + start;
    }
    if (start < bytesRead) {
      heldBytes += bytesRead - start;
      if (heldBytes <= MAX_LINE) held.push(Buffer.from(got.subarray(start)));
      else held = [];
    }
    at += bytesRead;
  }
  return end;
}

/** The most a page is given at once, and what a reader holds in memory of a longer conversation (its end), in characters. */
const ALL = 12_000_000;
const HELD = 2 * ALL;

/** Turns the lines of a Claude Code transcript into Maalem's own events, across compactions, one line at a time. */
export class TranscriptReader {
  /** The end of the conversation: all of it, unless it is very long. */
  readonly events: SessionEvent[] = [];
  /** The size of each of `events`, as JSON. */
  readonly sizes: number[] = [];
  /** How many events came before the first of `events`. */
  dropped = 0;
  private held = 0;
  cwd?: string;
  branch?: string;
  title?: string;
  /** The person gave the title: the agent's own do not replace it. */
  private named = false;
  /** Folders worked in or written to, the latest last. */
  readonly places = new Set<string>();
  private readonly seen = new Set<string>();
  private lastWasText = false;

  private push(ts: number, kind: string, data: unknown, text = false) {
    const e: SessionEvent = { seq: this.dropped + this.events.length + 1, ts, kind, data };
    // measured now, which also lets go of the megabytes a clipped text was cut from (the engine keeps them until the string is used)
    const size = JSON.stringify(e).length;
    this.events.push(e);
    this.sizes.push(size);
    this.held += size;
    this.lastWasText = text;
    if (this.held <= HELD) return;
    let n = 0;
    while (this.held > ALL + ALL / 4) this.held -= this.sizes[n++]!;
    this.events.splice(0, n);
    this.sizes.splice(0, n);
    this.dropped += n;
  }

  private place(dir: string) {
    this.places.delete(dir);
    this.places.add(dir);
    if (this.places.size > 50) this.places.delete(this.places.values().next().value!);
  }

  line(l: string): void {
    // cheap filter first: most lines of a transcript are bookkeeping, and some are megabytes long
    if (!/^\{[^{]{0,400}"type":"(user|assistant|ai-title|custom-title)"/.test(l) && !l.includes('"type":"user"') && !l.includes('"type":"assistant"') && !l.includes('"queued_command"')) return;
    // the fields are what they usually are: each one is checked where it is used, an odd line must not stop the reading
    let j: { type?: string; uuid?: string; cwd?: unknown; gitBranch?: unknown; timestamp?: unknown; isSidechain?: boolean; isMeta?: boolean; isCompactSummary?: boolean; message?: { content?: unknown } | null; attachment?: { type?: unknown; prompt?: unknown } | null; aiTitle?: unknown; customTitle?: unknown };
    try {
      j = JSON.parse(l);
    } catch {
      return;
    }
    if (j.type === "ai-title" || j.type === "custom-title") {
      if (str(j.customTitle)) [this.title, this.named] = [str(j.customTitle), true];
      else if (!this.named) this.title = str(j.aiTitle) || this.title;
      return;
    }
    // what the person typed while the agent worked is not a message of theirs in the file
    if (j.type === "attachment" && j.attachment?.type === "queued_command") Object.assign(j, { type: "user", message: { content: j.attachment.prompt } });
    if ((j.type !== "user" && j.type !== "assistant") || j.isSidechain) return;
    if (j.uuid) {
      if (this.seen.has(j.uuid)) return; // a compaction may write again what it keeps
      this.seen.add(j.uuid);
    }
    if (str(j.cwd)) this.place((this.cwd = str(j.cwd)));
    if (str(j.gitBranch)) this.branch = str(j.gitBranch);
    if (j.isMeta || j.isCompactSummary) return;
    const ts = Date.parse(str(j.timestamp)) || 0;
    const c = j.message?.content;
    const blocks: Block[] = typeof c === "string" ? [{ type: "text", text: c }] : Array.isArray(c) ? (c as Block[]) : [];
    for (const b of blocks) {
      if (b?.type === "text" && j.type === "user") {
        const t = said(str(b.text));
        if (t) this.push(ts, "user_prompt", { text: clip(t, 20_000) });
      } else if (b?.type === "text") {
        const t = str(b.text).trim();
        if (t) this.push(ts, "update", { sessionUpdate: "agent_message_chunk", content: { type: "text", text: (this.lastWasText ? "\n\n" : "") + clip(t, 20_000) } }, true);
      } else if (b?.type === "tool_use" && b.id) {
        const name = str(b.name);
        const i = b.input ?? {};
        const file = str(i.file_path) || str(i.notebook_path);
        if (file.startsWith("/") && KIND[name] === "edit") this.place(path.dirname(file));
        this.push(ts, "update", {
          sessionUpdate: "tool_call", toolCallId: b.id, toolName: name, kind: KIND[name] ?? "other", status: "pending",
          title: clip(str(i.description) || str(i.command).split("\n")[0]! || (file ? `${name} ${file}` : name), 200),
          rawInput: Object.fromEntries(Object.entries(i).slice(0, 20).map(([k, v]) => [k, typeof v === "string" ? clip(v) : clip(JSON.stringify(v) ?? "", 500)])),
          ...(file ? { locations: [{ path: file }] } : {}),
          ...(file && (typeof i.new_string === "string" || typeof i.content === "string") ? { content: [{ type: "diff", path: file, oldText: clip(str(i.old_string)), newText: clip(str(i.new_string) || str(i.content)) }] } : {}),
        });
      } else if (b?.type === "tool_result" && b.tool_use_id) {
        const out = textOf(b.content);
        this.push(ts, "update", { sessionUpdate: "tool_call_update", toolCallId: b.tool_use_id, status: b.is_error ? "failed" : "completed", ...(out ? { content: [{ type: "content", content: { type: "text", text: clip(out) } }] } : {}) });
      }
    }
  }
}

const endAt = async (fh: FileHandle, offset: number) => {
  const b = Buffer.alloc(Math.min(offset, 512));
  return b.length ? b.subarray(0, (await fh.read(b, 0, b.length, offset - b.length)).bytesRead) : b;
};

/** A transcript that is still being written: each read takes only what was added. */
export class LiveTranscript {
  private epoch = "";
  private reader = new TranscriptReader();
  private offset = 0;
  private ino = 0;
  private updatedAt = 0;
  /** The bytes just before `offset`: other ones there mean that lines were taken away, not only added. */
  private before = Buffer.alloc(0);
  private busy: Promise<unknown> = Promise.resolve();

  constructor(private readonly file: string) {}

  /** What came after `cursor`; without one (or with one of another life of the file), the end of the conversation, or all of it. */
  read(cursor?: string, all = false): Promise<ExternalConversation> {
    const next = this.busy.then(() => this.take(cursor, all));
    this.busy = next.catch(() => {});
    return next;
  }

  private async take(cursor: string | undefined, all: boolean): Promise<ExternalConversation> {
    const fh = await open(this.file, "r");
    try {
      const st = await fh.stat();
      if (!this.epoch || st.ino !== this.ino || st.size < this.offset || !(await endAt(fh, this.offset)).equals(this.before)) {
        Object.assign(this, { epoch: randomUUID().slice(0, 8), reader: new TranscriptReader(), offset: 0, ino: st.ino });
      }
      this.updatedAt = Math.round(st.mtimeMs);
      // a line still being written waits for the next reading
      this.offset = await eachLine(fh, this.offset, st.size, (l) => this.reader.line(l));
      this.before = await endAt(fh, this.offset);
    } finally {
      await fh.close();
    }
    const { events: list, sizes, dropped } = this.reader;
    const total = dropped + list.length;
    const [epoch, n] = (cursor ?? "").split(":");
    let from = epoch === this.epoch && Number(n) >= dropped && Number(n) <= total ? Number(n) - dropped : -1;
    const reset = from < 0;
    if (reset) {
      from = list.length;
      for (let room = all ? ALL : 1_500_000; from > 0 && room > 0; from--) room -= sizes[from - 1]!;
    }
    return { title: this.reader.title, cwd: this.reader.cwd, branch: this.reader.branch, places: [...this.reader.places], updatedAt: this.updatedAt, events: list.slice(from), cursor: `${this.epoch}:${total}`, reset, earlier: reset ? dropped + from : 0 };
  }
}
