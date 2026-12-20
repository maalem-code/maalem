import { z } from "zod";

/**
 * The direct connection between a page and its daemon: a WebRTC data channel. The hosted service only introduces them (these
 * signalling payloads travel through it, opaque to its code) and then carries nothing: the traffic is encrypted between the two ends (DTLS).
 */

/** What the two ends tell each other to set the connection up. The page offers, the daemon answers; both trickle candidates. */
export const rtcSignal = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("offer"), sdp: z.string().max(100_000) }),
  z.object({ kind: z.literal("answer"), sdp: z.string().max(100_000) }),
  z.object({
    kind: z.literal("candidate"),
    /** `null` ends the candidates. */
    candidate: z.object({ candidate: z.string().max(2000), sdpMid: z.string().max(100).nullish(), sdpMLineIndex: z.number().int().nullish() }).nullable(),
  }),
]);
export type RtcSignal = z.infer<typeof rtcSignal>;

/** The name of the data channel the page opens. */
export const RTC_CHANNEL = "maalem";

/** Largest piece sent in one channel message: browsers and SCTP stacks differ above ~16 KiB, and a few messages (a diff, a file) are megabytes. */
export const RTC_CHUNK = 16 * 1024;

/**
 * Cuts one protocol message (JSON text) into channel messages `<id>.<index>/<count>|<piece>`, every message framed the same way.
 * The id only has to differ between messages in flight on one channel.
 */
export function chunkMessage(text: string, id: number, size = RTC_CHUNK): string[] {
  // pieces are sent as strings (UTF-8 on the wire): never cut between the two halves of a surrogate pair, which would not survive
  const cuts: string[] = [];
  for (let from = 0; from < text.length; ) {
    let to = Math.min(text.length, from + size);
    const last = text.charCodeAt(to - 1);
    if (to < text.length && last >= 0xd800 && last <= 0xdbff) to = to - 1 > from ? to - 1 : Math.min(text.length, from + 2); // a piece smaller than a pair still carries the whole pair
    cuts.push(text.slice(from, to));
    from = to;
  }
  if (!cuts.length) cuts.push("");
  return cuts.map((piece, i) => `${id}.${i}/${cuts.length}|${piece}`);
}

/** The most pieces one message may have (8 MiB / 16 KiB = 512): beyond it the message is refused, as the daemon's own socket refuses it. */
export const RTC_MAX_CHUNKS = 600;
/** The most messages being reassembled at once. */
const MAX_PENDING = 64;

/** Puts the pieces of messages back together; returns the whole text when its last piece arrives. Malformed pieces are dropped. */
export class Reassembler {
  private pending = new Map<string, { count: number; parts: string[]; got: number }>();

  push(piece: string): string | undefined {
    const m = /^(\d{1,12})\.(\d{1,4})\/(\d{1,4})\|/.exec(piece);
    if (!m) return undefined;
    const [id, index, count] = [m[1]!, Number(m[2]), Number(m[3])];
    if (count < 1 || count > RTC_MAX_CHUNKS || index >= count) return undefined;
    const body = piece.slice(m[0].length);
    if (count === 1) return body;
    let p = this.pending.get(id);
    if (!p) {
      if (this.pending.size >= MAX_PENDING) this.pending.delete(this.pending.keys().next().value!);
      p = { count, parts: new Array<string>(count), got: 0 };
      this.pending.set(id, p);
    }
    if (p.count !== count) return void this.pending.delete(id);
    if (p.parts[index] === undefined) p.got++;
    p.parts[index] = body;
    if (p.got < p.count) return undefined;
    this.pending.delete(id);
    return p.parts.join("");
  }
}
