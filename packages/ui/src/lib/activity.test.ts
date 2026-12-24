import { beforeAll, beforeEach, describe, expect, test, vi } from "vitest";

// the module remembers choices in localStorage, which the node test environment lacks
const data = new Map<string, string>();
vi.stubGlobal("localStorage", { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) });
let m: typeof import("./activity");
beforeAll(async () => {
  m = await import("./activity");
});

describe("activity bar order", () => {
  beforeEach(() => {
    m.activityOrder.value = [];
    m.activityHidden.value = [];
  });
  test("core items come first, in a fixed natural order", () => {
    expect(m.allItems.value.map((i) => i.key).slice(0, 2)).toEqual(["explorer", "tasks"]);
  });
  test("moving an icon puts it before the target and is remembered", async () => {
    m.moveItem("tasks", "explorer");
    expect(m.visibleItems.value.map((i) => i.key).slice(0, 2)).toEqual(["tasks", "explorer"]);
    await Promise.resolve();
    expect(m.activityOrder.value).toContain("tasks");
  });
  test("hiding removes an icon and showing brings it back; the sessions always stay", () => {
    m.hideItem("tasks");
    expect(m.visibleItems.value.some((i) => i.key === "tasks")).toBe(false);
    m.showItem("tasks");
    expect(m.visibleItems.value.some((i) => i.key === "tasks")).toBe(true);
    m.hideItem("explorer");
    expect(m.visibleItems.value.some((i) => i.key === "explorer")).toBe(true);
    expect(m.hiddenItems.value.some((i) => i.key === "explorer")).toBe(false);
  });
});
