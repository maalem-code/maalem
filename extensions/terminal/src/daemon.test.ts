import { describe, expect, it } from "bun:test";
import type { ExtRequest } from "@maalem/ext-api";
import ext from "./daemon.js";

const ID = "11111111-2222-3333-4444-555555555555";
const user = (role: "admin" | "member") => ({ id: role, name: role, role }) as never;
function request(role: "admin" | "member", dir: string) {
  const out: { type: string; data: any }[] = [];
  const req = { user: user(role), reply: (type: string, data: unknown) => out.push({ type, data }), repos: () => [], sessionDirs: () => [dir] } as unknown as ExtRequest;
  return { req, out };
}
const text = (out: { type: string; data: any }[]) => out.filter((o) => o.type === "data").map((o) => Buffer.from(o.data.data, "base64").toString()).join("");
const until = async (f: () => boolean) => {
  for (let i = 0; i < 100 && !f(); i++) await Bun.sleep(30);
  expect(f()).toBe(true);
};

describe.skipIf(process.platform === "win32")("terminal extension", () => {
  process.env.SHELL = "/bin/sh"; // a bare shell: the person's own rc files may ask questions
  const contrib = Promise.resolve(ext.activate({ dataDir: "/tmp", config: {}, log() {}, sessionDirs: () => [], repos: () => [] })) as Promise<any>;

  it("refuses everyone but admins", async () => {
    const { handlers } = await contrib;
    expect(() => handlers.open({ id: ID, cols: 80, rows: 24 }, request("member", "/tmp").req)).toThrow(/admin/);
  });

  it("runs a shell in the session's folder, takes input, and shows the screen again to a page that comes back", async () => {
    const { handlers, dispose } = await contrib;
    const a = request("admin", "/tmp");
    handlers.open({ id: ID, session: "s", cols: 80, rows: 24 }, a.req);
    await Bun.sleep(300);
    handlers.input({ id: ID, data: "echo marker-$((20+22)); pwd\n" }, a.req);
    await until(() => text(a.out).includes("marker-42"));
    expect(text(a.out)).toMatch(/\/tmp|\/private\/tmp/);

    const b = request("admin", "/tmp"); // the same person, another page
    handlers.open({ id: ID, session: "s", cols: 100, rows: 30 }, b.req);
    expect(text(b.out)).toContain("marker-42");

    handlers.close({ id: ID }, b.req);
    await until(() => a.out.some((o) => o.type === "exit" || o.type === "data") );
    await dispose();
  });

  it("validates its input", async () => {
    const { handlers } = await contrib;
    expect(() => handlers.open({ id: "../x", cols: 80, rows: 24 }, request("admin", "/tmp").req)).toThrow();
    expect(() => handlers.input({ id: ID, data: 5 }, request("admin", "/tmp").req)).toThrow();
  });
});
