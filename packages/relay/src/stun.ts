import { randomBytes } from "node:crypto";
import net from "node:net";

/**
 * A small STUN server (RFC 5389, Binding only): it tells a peer which address and port the internet sees it at, which is what two
 * peers behind NATs need to try a direct connection. No authentication and no relaying (that is TURN, which this is not). Like every STUN server it answers a 20-byte request
 * with 32 bytes (IPv4) or 44 (IPv6): a small amplification factor, kept that low by adding nothing but the mapped address.
 */
const MAGIC = 0x2112a442;
const BINDING_REQUEST = 0x0001;
const BINDING_SUCCESS = 0x0101;
const XOR_MAPPED_ADDRESS = 0x0020;
const HEADER = 20;

export interface Reflexive {
  family: 4 | 6;
  address: string;
  port: number;
}

/** A Binding request with a fresh transaction id (what a client sends). */
export function bindingRequest(txid: Buffer = randomBytes(12)): { packet: Buffer; txid: Buffer } {
  const b = Buffer.alloc(HEADER);
  b.writeUInt16BE(BINDING_REQUEST, 0);
  b.writeUInt16BE(0, 2);
  b.writeUInt32BE(MAGIC, 4);
  txid.copy(b, 8);
  return { packet: b, txid };
}

function ipv4ToBytes(ip: string): Buffer | undefined {
  const p = ip.split(".").map(Number);
  return p.length === 4 && p.every((n) => Number.isInteger(n) && n >= 0 && n < 256) ? Buffer.from(p) : undefined;
}
function ipv6ToBytes(ip: string): Buffer | undefined {
  const bare = ip.split("%")[0]!;
  if (!net.isIPv6(bare)) return undefined;
  // expand `::` and an embedded IPv4 tail
  let s = bare;
  const v4 = s.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (v4) {
    const b = ipv4ToBytes(v4[1]!)!;
    s = s.replace(v4[1]!, `${((b[0]! << 8) | b[1]!).toString(16)}:${((b[2]! << 8) | b[3]!).toString(16)}`);
  }
  const [head, tail] = s.split("::");
  const h = head ? head.split(":") : [];
  const t = tail !== undefined && tail ? tail.split(":") : [];
  const groups = tail === undefined ? h : [...h, ...Array<string>(8 - h.length - t.length).fill("0"), ...t];
  if (groups.length !== 8) return undefined;
  const out = Buffer.alloc(16);
  groups.forEach((g, i) => out.writeUInt16BE(parseInt(g, 16), i * 2));
  return out;
}
const bytesToIpv4 = (b: Buffer) => [...b].join(".");
function bytesToIpv6(b: Buffer): string {
  const g: string[] = [];
  for (let i = 0; i < 16; i += 2) g.push(b.readUInt16BE(i).toString(16));
  return g.join(":");
}

/** The answer to a Binding request from `remote`, or undefined when the packet is not one (it is then ignored, silently). */
export function answerBinding(packet: Buffer, remote: { address: string; port: number }): Buffer | undefined {
  if (packet.length < HEADER || (packet[0]! & 0xc0) !== 0) return undefined; // the two top bits of a STUN message are zero
  if (packet.readUInt32BE(4) !== MAGIC) return undefined; // an RFC 3489 client: not supported
  if (packet.readUInt16BE(0) !== BINDING_REQUEST) return undefined;
  const len = packet.readUInt16BE(2);
  if (len % 4 !== 0 || packet.length !== HEADER + len) return undefined;
  const txid = packet.subarray(8, 20);
  const mapped = remote.address.startsWith("::ffff:") ? remote.address.slice(7) : remote.address;
  const v4 = ipv4ToBytes(mapped);
  const v6 = v4 ? undefined : ipv6ToBytes(mapped);
  const addr = v4 ?? v6;
  if (!addr) return undefined;
  const attr = Buffer.alloc(4 + 4 + addr.length);
  attr.writeUInt16BE(XOR_MAPPED_ADDRESS, 0);
  attr.writeUInt16BE(4 + addr.length, 2);
  attr[5] = v4 ? 0x01 : 0x02;
  attr.writeUInt16BE(remote.port ^ (MAGIC >>> 16), 6);
  const mask = Buffer.concat([Buffer.from([0x21, 0x12, 0xa4, 0x42]), txid]);
  for (let i = 0; i < addr.length; i++) attr[8 + i] = addr[i]! ^ mask[i]!;
  const out = Buffer.alloc(HEADER + attr.length);
  out.writeUInt16BE(BINDING_SUCCESS, 0);
  out.writeUInt16BE(attr.length, 2);
  out.writeUInt32BE(MAGIC, 4);
  txid.copy(out, 8);
  attr.copy(out, HEADER);
  return out;
}

/** What a client reads in a Binding success response to its request `txid`. */
export function parseBindingResponse(packet: Buffer, txid: Buffer): Reflexive | undefined {
  if (packet.length < HEADER || packet.readUInt16BE(0) !== BINDING_SUCCESS || packet.readUInt32BE(4) !== MAGIC) return undefined;
  if (!packet.subarray(8, 20).equals(txid)) return undefined;
  const end = Math.min(packet.length, HEADER + packet.readUInt16BE(2));
  const mask = Buffer.concat([Buffer.from([0x21, 0x12, 0xa4, 0x42]), txid]);
  for (let o = HEADER; o + 4 <= end; ) {
    const type = packet.readUInt16BE(o);
    const len = packet.readUInt16BE(o + 2);
    if (o + 4 + len > end) return undefined;
    if (type === XOR_MAPPED_ADDRESS && len >= 8) {
      const family = packet[o + 5];
      const size = family === 0x01 ? 4 : family === 0x02 ? 16 : 0;
      if (!size || len < 4 + size) return undefined;
      const raw = Buffer.from(packet.subarray(o + 8, o + 8 + size));
      for (let i = 0; i < size; i++) raw[i] = raw[i]! ^ mask[i]!;
      return { family: size === 4 ? 4 : 6, address: size === 4 ? bytesToIpv4(raw) : bytesToIpv6(raw), port: packet.readUInt16BE(o + 6) ^ (MAGIC >>> 16) };
    }
    o += 4 + len + ((4 - (len % 4)) % 4);
  }
  return undefined;
}

export interface StunServer {
  port: number;
  stop(): void;
}

/** Listens on UDP. Port 0 picks a free one (tests). */
export async function startStunServer(port: number, hostname = "0.0.0.0"): Promise<StunServer> {
  const socket = await Bun.udpSocket({
    port,
    hostname,
    socket: {
      data(sock, data, rport, raddr) {
        const answer = answerBinding(Buffer.from(data), { address: raddr, port: rport });
        if (answer) {
          try {
            sock.send(answer, rport, raddr);
          } catch {
            /* a source address we cannot answer (an unroutable one): nothing to do */
          }
        }
      },
    },
  });
  return { port: socket.port, stop: () => socket.close() };
}

/** Asks a STUN server what address the internet sees this machine at (a daemon uses it to tell its pages where to try). */
export async function discoverReflexive(host: string, port: number, timeoutMs = 2000): Promise<Reflexive | undefined> {
  const { packet, txid } = bindingRequest();
  return new Promise<Reflexive | undefined>(async (resolve) => {
    let done = false;
    const finish = (r?: Reflexive) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      sock.close();
      resolve(r);
    };
    const sock = await Bun.udpSocket({ socket: { data: (_s, data) => { const r = parseBindingResponse(Buffer.from(data), txid); if (r) finish(r); } } });
    const timer = setTimeout(() => finish(undefined), timeoutMs);
    sock.send(packet, port, host);
  });
}
