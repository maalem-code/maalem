import { randomUUID } from "node:crypto";
import { open } from "node:fs/promises";
import path from "node:path";
import type { ExternalConversation, SessionEvent } from "@maalem/protocol";

/** What a reader needs of a long tool result; the transcript keeps the whole. */
const CLIP = 4000;
const clip = (t: string, n = CLIP) => (t.length > n ? `${t.slice(0, n)}…` : t);
type Block = { type?: string; text?: unknown; id?: string; name?: string; input?: Record<string, unknown>; tool_use_id?: string; content?: unknown; is_error?: boolean };
const textOf = (c: unknown): string => (typeof c === "string" ? c : Array.isArray(c) ? (c as Block[]).map((b) => (b?.type === "text" ? String(b.text ?? "") : "")).filter(Boolean).join("\n") : "");
/** What the person typed: not the reminders and command tags the runtime adds. */
const said = (t: string) => {
  const own = t.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, "").trim();
  return /^<[a-z-]+>/.test(own) ? "" : own;
};
const KIND: Record<string, string> = { Bash: "execute", Read: "read", Edit: "edit", Write: "edit", MultiEdit: "edit", NotebookEdit: "edit", Grep: "search", Glob: "search", WebFetch: "fetch", WebSearch: "fetch", Agent: "think", Task: "think" };
const str = (v: unknown) => (typeof v === "string" ? v : "");

/** Turns the lines of a Claude Code transcript into Maalem's own events, across compactions, one line at a time. */
export class TranscriptReader {
  readonly events: SessionEvent[] = [];
  cwd?: string;
  branch?: string;
  title?: string;
  /** Folders worked in or written to, the latest last. */
  readonly places = new Set<string>();
  private readonly seen = new Set<string>();
  private lastWasText = false;

  private push(ts: number, kind: string, data: unknown, text = false) {
    this.events.push({ seq: this.events.length + 1, ts, kind, data });
    this.lastWasText = text;
  }

  private place(dir: string) {
    this.places.delete(dir);
    this.places.add(dir);
    if (this.places.size > 50) this.places.delete(this.places.values().next().value!);
  }

  line(l: string): void {
    // cheap filter first: most lines of a transcript are bookkeeping, and some are megabytes long
    if (!/^\{[^{]{0,400}"type":"(user|assistant|ai-title|custom-title)"/.test(l) && !l.includes('"type":"user"') && !l.includes('"type":"assistant"')) return;
    let j: { type?: string; uuid?: string; cwd?: string; gitBranch?: string; timestamp?: string; isSidechain?: boolean; isMeta?: boolean; isCompactSummary?: boolean; message?: { content?: unknown }; aiTitle?: string; customTitle?: string };
    try {
      j = JSON.parse(l);
    } catch {
      return;
    }
    if (j.type === "ai-title" || j.type === "custom-title") return void (this.title = j.customTitle || j.aiTitle || this.title);
    if ((j.type !== "user" && j.type !== "assistant") || j.isSidechain) return;
    if (j.uuid) {
      if (this.seen.has(j.uuid)) return; // a compaction may write again what it keeps
      this.seen.add(j.uuid);
    }
    if (j.cwd) this.place((this.cwd = j.cwd));
    if (j.gitBranch) this.branch = j.gitBranch;
    if (j.isMeta || j.isCompactSummary) return;
    const ts = Date.parse(j.timestamp ?? "") || 0;
    const c = j.message?.content;
    const blocks: Block[] = typeof c === "string" ? [{ type: "text", text: c }] : Array.isArray(c) ? (c as Block[]) : [];
    for (const b of blocks) {
      if (b?.type === "text" && j.type === "user") {
        const t = said(String(b.text ?? ""));
        if (t) this.push(ts, "user_prompt", { text: clip(t, 20_000) });
      } else if (b?.type === "text") {
        const t = String(b.text ?? "").trim();
        if (t) this.push(ts, "update", { sessionUpdate: "agent_message_chunk", content: { type: "text", text: (this.lastWasText ? "\n\n" : "") + clip(t, 20_000) } }, true);
      } else if (b?.type === "tool_use" && b.id) {
        const name = b.name ?? "";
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

/** A transcript that is still being written: each read takes only what was added. */
export class LiveTranscript {
  private epoch = "";
  private reader = new TranscriptReader();
  private offset = 0;
  private ino = 0;
  private rest: Buffer = Buffer.alloc(0);
  private updatedAt = 0;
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
      if (!this.epoch || st.ino !== this.ino || st.size < this.offset) {
        Object.assign(this, { epoch: randomUUID().slice(0, 8), reader: new TranscriptReader(), offset: 0, ino: st.ino, rest: Buffer.alloc(0) });
      }
      this.updatedAt = Math.round(st.mtimeMs);
      const chunk = Buffer.alloc(8 * 1024 * 1024);
      while (this.offset < st.size) {
        const { bytesRead } = await fh.read(chunk, 0, Math.min(chunk.length, st.size - this.offset), this.offset);
        if (!bytesRead) break;
        this.offset += bytesRead;
        let buf = Buffer.concat([this.rest, chunk.subarray(0, bytesRead)]);
        for (let nl = buf.indexOf(10); nl >= 0; nl = buf.indexOf(10)) {
          this.reader.line(buf.toString("utf8", 0, nl));
          buf = buf.subarray(nl + 1);
        }
        this.rest = Buffer.from(buf); // a line still being written
      }
    } finally {
      await fh.close();
    }
    const list = this.reader.events;
    const [epoch, n] = (cursor ?? "").split(":");
    let from = epoch === this.epoch && Number(n) <= list.length ? Number(n) : -1;
    const reset = from < 0;
    if (reset) {
      from = list.length;
      for (let room = all ? 12_000_000 : 1_500_000; from > 0 && room > 0; from--) room -= JSON.stringify(list[from - 1]).length;
    }
    return { title: this.reader.title, cwd: this.reader.cwd, branch: this.reader.branch, places: [...this.reader.places], updatedAt: this.updatedAt, events: list.slice(from), cursor: `${this.epoch}:${list.length}`, reset, earlier: reset ? from : 0 };
  }
}
