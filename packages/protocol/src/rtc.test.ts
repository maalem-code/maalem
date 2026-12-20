import { describe, expect, test } from "bun:test";
import { Reassembler, RTC_MAX_CHUNKS, chunkMessage, rtcSignal } from "./rtc.js";

describe("chunking", () => {
  test("a small message is one piece and comes back as is", () => {
    const [p, ...rest] = chunkMessage('{"t":"ping"}', 1);
    expect(rest).toEqual([]);
    expect(new Reassembler().push(p!)).toBe('{"t":"ping"}');
  });
  test("a big message is cut and reassembled whatever the order, with unicode intact", () => {
    const text = "é€😀".repeat(20_000);
    const pieces = chunkMessage(text, 7, 1000);
    expect(pieces.length).toBeGreaterThan(10);
    const r = new Reassembler();
    const order = [...pieces.keys()].sort((a, b) => ((a * 7919) % 31) - ((b * 7919) % 31));
    let out: string | undefined;
    for (const i of order) out = r.push(pieces[i]!) ?? out;
    expect(out).toBe(text);
  });
  test("a surrogate pair is never cut in two, even when the size falls inside it", () => {
    const text = "a😀b😀c😀";
    for (const size of [1, 2, 3, 4, 5]) {
      const pieces = chunkMessage(text, 1, size);
      for (const p of pieces) expect(p.slice(p.indexOf("|") + 1)).not.toMatch(/[\ud800-\udbff]$|^[\udc00-\udfff]/);
      const r = new Reassembler();
      expect(pieces.map((p) => r.push(p)).filter((x) => x !== undefined).pop()).toBe(text);
    }
  });
  test("two messages in flight do not mix", () => {
    const a = chunkMessage("A".repeat(50), 1, 20), b = chunkMessage("B".repeat(50), 2, 20);
    const r = new Reassembler();
    const got: (string | undefined)[] = [];
    for (let i = 0; i < 3; i++) { got.push(r.push(a[i]!)); got.push(r.push(b[i]!)); }
    expect(got.filter(Boolean)).toEqual(["A".repeat(50), "B".repeat(50)]);
  });
  test("empty text is one empty piece", () => {
    expect(new Reassembler().push(chunkMessage("", 1)[0]!)).toBe("");
  });
  test("malformed, inconsistent or absurd pieces are dropped, a repeated piece counts once", () => {
    const r = new Reassembler();
    expect(r.push("garbage")).toBeUndefined();
    expect(r.push("1.5/3|x")).toBeUndefined();
    expect(r.push(`1.0/${RTC_MAX_CHUNKS + 1}|x`)).toBeUndefined();
    expect(r.push("2.0/2|a")).toBeUndefined();
    expect(r.push("2.0/2|a")).toBeUndefined();
    expect(r.push("2.1/3|b")).toBeUndefined(); // count changed: the message is dropped
    expect(r.push("2.1/2|b")).toBeUndefined();
    expect(r.push("3.0/2|a")).toBeUndefined();
    expect(r.push("3.1/2|b")).toBe("ab");
  });
});

describe("signalling payloads", () => {
  test("offers, answers and candidates validate; anything else does not", () => {
    expect(rtcSignal.safeParse({ kind: "offer", sdp: "v=0" }).success).toBe(true);
    expect(rtcSignal.safeParse({ kind: "candidate", candidate: null }).success).toBe(true);
    expect(rtcSignal.safeParse({ kind: "candidate", candidate: { candidate: "candidate:1 1 udp 1 1.2.3.4 5 typ host", sdpMid: "0", sdpMLineIndex: 0 } }).success).toBe(true);
    expect(rtcSignal.safeParse({ kind: "evil" }).success).toBe(false);
    expect(rtcSignal.safeParse({ kind: "offer" }).success).toBe(false);
  });
});
