import { describe, expect, test } from "bun:test";
import { answerBinding, bindingRequest, discoverReflexive, parseBindingResponse, startStunServer } from "./stun.js";

describe("STUN binding", () => {
  test("the answer carries the sender's address, XOR-masked, and echoes the transaction id", () => {
    const { packet, txid } = bindingRequest();
    const res = answerBinding(packet, { address: "203.0.113.9", port: 54321 })!;
    expect(res.readUInt16BE(0)).toBe(0x0101);
    expect(res.subarray(8, 20).equals(txid)).toBe(true);
    // not the plain port in the packet (it is XOR-masked)
    expect(res.readUInt16BE(26)).not.toBe(54321);
    expect(parseBindingResponse(res, txid)).toEqual({ family: 4, address: "203.0.113.9", port: 54321 });
  });
  test("IPv6 and IPv4-mapped addresses", () => {
    const { packet, txid } = bindingRequest();
    expect(parseBindingResponse(answerBinding(packet, { address: "2001:db8::1", port: 4000 })!, txid)).toEqual({ family: 6, address: "2001:db8:0:0:0:0:0:1", port: 4000 });
    expect(parseBindingResponse(answerBinding(packet, { address: "::ffff:198.51.100.7", port: 9 })!, txid)).toEqual({ family: 4, address: "198.51.100.7", port: 9 });
    expect(parseBindingResponse(answerBinding(packet, { address: "fe80::1%en0", port: 9 })!, txid)?.family).toBe(6);
  });
  test("a response for another transaction is not mine", () => {
    const a = bindingRequest();
    const b = bindingRequest();
    expect(parseBindingResponse(answerBinding(a.packet, { address: "1.2.3.4", port: 1 })!, b.txid)).toBeUndefined();
  });
  test("anything that is not a well-formed Binding request is ignored", () => {
    const { packet } = bindingRequest();
    const remote = { address: "1.2.3.4", port: 5 };
    expect(answerBinding(Buffer.alloc(0), remote)).toBeUndefined();
    expect(answerBinding(packet.subarray(0, 19), remote)).toBeUndefined();
    const notStun = Buffer.from(packet); notStun[0] = 0x80;
    expect(answerBinding(notStun, remote)).toBeUndefined();
    const oldCookie = Buffer.from(packet); oldCookie.writeUInt32BE(0, 4);
    expect(answerBinding(oldCookie, remote)).toBeUndefined();
    const wrongType = Buffer.from(packet); wrongType.writeUInt16BE(0x0101, 0);
    expect(answerBinding(wrongType, remote)).toBeUndefined();
    const badLen = Buffer.from(packet); badLen.writeUInt16BE(8, 2);
    expect(answerBinding(badLen, remote)).toBeUndefined();
    expect(answerBinding(Buffer.concat([packet, Buffer.alloc(4)]), remote)).toBeUndefined(); // length field says 0
    expect(answerBinding(packet, { address: "not-an-ip", port: 5 })).toBeUndefined();
  });
  test("the answer adds nothing but the mapped address (at most 2.2x a minimal request)", () => {
    const { packet } = bindingRequest();
    expect(answerBinding(packet, { address: "1.2.3.4", port: 5 })!.length).toBe(32);
    expect(answerBinding(packet, { address: "2001:db8::1", port: 5 })!.length).toBe(44);
  });
  test("parsing survives truncated or odd responses", () => {
    const { packet, txid } = bindingRequest();
    const res = answerBinding(packet, { address: "1.2.3.4", port: 5 })!;
    expect(parseBindingResponse(res.subarray(0, 24), txid)).toBeUndefined();
    expect(parseBindingResponse(Buffer.alloc(3), txid)).toBeUndefined();
    const other = Buffer.from(res); other.writeUInt16BE(0x0101 + 1, 0);
    expect(parseBindingResponse(other, txid)).toBeUndefined();
  });
});

describe("STUN server over UDP", () => {
  test("a client learns the address it comes from", async () => {
    const server = await startStunServer(0, "127.0.0.1");
    const r = await discoverReflexive("127.0.0.1", server.port, 2000);
    expect(r).toMatchObject({ family: 4, address: "127.0.0.1" });
    expect(r!.port).toBeGreaterThan(0);
    server.stop();
  });
  test("a client without a server times out with nothing", async () => {
    const server = await startStunServer(0, "127.0.0.1");
    const port = server.port;
    server.stop();
    expect(await discoverReflexive("127.0.0.1", port, 300)).toBeUndefined();
  });
  test("garbage gets no answer and does not stop the server", async () => {
    const server = await startStunServer(0, "127.0.0.1");
    const sock = await Bun.udpSocket({ socket: { data() {} } });
    sock.send(Buffer.from("hello there, not a STUN message at all"), server.port, "127.0.0.1");
    expect(await discoverReflexive("127.0.0.1", server.port, 2000)).toBeDefined();
    sock.close();
    server.stop();
  });
});
