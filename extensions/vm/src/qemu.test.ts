import { expect, test } from "bun:test";
import { parsePs, stripTelnet } from "./qemu.js";

test("finds the screen and the serial consoles of running machines", () => {
  const [a, b, ...rest] = parsePs(`  101 /usr/bin/qemu-system-x86_64 -name guest=demo,debug-threads=on -vnc 127.0.0.1:1 -serial mon:telnet:127.0.0.1:4444,server,nowait -m 1G
  102 qemu-system-aarch64 -display vnc=unix:vnc.sock -chardev socket,id=c0,path=/tmp/s.sock,server=on,wait=off -serial chardev:c0 -serial stdio
  103 /bin/zsh -c grep qemu-system`);
  expect(rest).toEqual([]);
  expect(a).toMatchObject({ pid: 101, name: "demo (x86_64)", endpoints: [{ kind: "screen", port: 5901 }, { kind: "serial", port: 4444, telnet: true }] });
  expect(b!.endpoints).toEqual([{ kind: "screen", path: "vnc.sock" }, { kind: "serial", path: "/tmp/s.sock" }]);
});

test("offers nothing that QEMU does not listen on locally", () => {
  const [m] = parsePs("1 qemu-system-arm -serial tcp:10.0.0.1:80,server -serial tcp:127.0.0.1:80 -vnc none -serial null");
  expect(m!.endpoints).toEqual([]);
});

test("removes telnet negotiation", () => {
  expect(stripTelnet(Buffer.from([0xff, 0xfb, 0x01, 0x6f, 0x6b, 0xff, 0xff])).toString("hex")).toBe("6f6bff");
});
