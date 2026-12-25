import { describe, expect, it } from "vitest";
import { readPlace, writePlace } from "./place";

const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
};

describe("place", () => {
  it("survives the tab: the last one used on the device seeds a new page", () => {
    const device = memory();
    writePlace({ session: "s1", view: { kind: "task", id: "t1" }, detail: true }, memory(), device);
    expect(readPlace(memory(), device)).toEqual({ session: "s1", view: { kind: "task", id: "t1" }, detail: true });
  });

  it("keeps a tab on its own place", () => {
    const tab = memory();
    const device = memory();
    writePlace({ session: "mine" }, tab, device);
    writePlace({ session: "other" }, memory(), device);
    expect(readPlace(tab, device).session).toBe("mine");
  });

  it("forgets pages that cannot be opened again, and anything unreadable", () => {
    const tab = memory();
    writePlace({ view: { kind: "audit" } }, tab, memory());
    expect(readPlace(tab, memory()).view).toBeUndefined();
    tab.setItem("maalem.place", "not json");
    expect(readPlace(tab, memory())).toEqual({});
  });
});
