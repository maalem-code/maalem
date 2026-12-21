import { describe, expect, test } from "vitest";
import type { ClientMessage, RelayUserInfo } from "@maalem/protocol";
import { createRelay } from "./relay";

const user = { name: "U" } as unknown as RelayUserInfo;
const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
};
const reply = (status: number, daemons: unknown[] = []) => (async () => new Response(JSON.stringify({ daemons }), { status })) as unknown as typeof fetch;

describe("relay slice", () => {
  test("admin messages", () => {
    const sent: ClientMessage[] = [];
    const r = createRelay({ send: (m) => sent.push(m) });
    r.connectRelay("https://x");
    r.disconnectRelay();
    expect(sent).toEqual([{ t: "relay_connect", url: "https://x" }, { t: "relay_disconnect" }]);
  });
  test("init loads the daemons and returns the one chosen before, if still listed", async () => {
    const storage = memory();
    const r = createRelay({ send: () => {}, fetch: reply(200, [{ id: "d1" }, { id: "d2" }]), storage });
    expect(await r.init(user, () => false)).toBeUndefined();
    expect(r.relay.value?.daemons.length).toBe(2);
    r.choose("d2");
    expect(r.chosen()).toBe("d2");
    expect(await r.init(user, () => false)).toBe("d2");
    storage.setItem("maalem.relayDaemon", "gone");
    expect(await r.init(user, () => false)).toBeUndefined();
    r.leave();
    expect(r.chosen()).toBeUndefined();
    expect(storage.getItem("maalem.relayDaemon")).toBeNull();
  });
  test("an expired cookie sends the person back to GitHub", async () => {
    const to: string[] = [];
    const r = createRelay({ send: () => {}, fetch: reply(401), storage: memory(), redirect: (u) => to.push(u) });
    await r.refreshDaemons();
    expect(to).toEqual(["/auth/github"]);
  });
});
