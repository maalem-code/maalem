import { describe, expect, it } from "vitest";
import { activate, closeGroup, closeOthers, closeTab, defaultState, findGroup, groupOfTab, groups, moveTab, openTab, restore, splitTab, type Node, type Split } from "./editorlayout";

const file = (path: string) => ({ kind: "file", scope: "repo", owner: "r1", path }) as const;
const shape = (n: Node): string => (n.type === "group" ? `[${n.tabs.map((t) => t.id.replace(/^panel:|^file:repo:r1:/, "")).join(",")}]` : `${n.dir === "row" ? "H" : "V"}(${n.children.map(shape).join(" ")})`);

const fresh = () => {
  const s = defaultState();
  openTab(s, file("code"));
  return s;
};

describe("editor layout", () => {
  it("starts with one group holding the three panels", () => {
    const s = defaultState();
    expect(shape(s.root)).toBe("[transcript,review,preview]");
    expect(findGroup(s, s.focused)?.active).toBe("panel:transcript");
  });

  it("opens a file once and focuses it afterwards", () => {
    const s = defaultState();
    openTab(s, file("a.ts"));
    openTab(s, file("b.ts"));
    openTab(s, file("a.ts"));
    const g = groups(s.root)[0]!;
    expect(g.tabs.filter((t) => t.kind === "file")).toHaveLength(2);
    expect(g.active).toBe("file:repo:r1:a.ts");
  });

  it("closing a tab activates a neighbour", () => {
    const s = defaultState();
    openTab(s, file("a.ts"));
    closeTab(s, "file:repo:r1:a.ts");
    expect(groups(s.root)[0]!.tabs).toHaveLength(3);
    expect(groups(s.root)[0]!.active).toBe("panel:preview");
  });

  it("splits to the right then below, and merges back when a group empties", () => {
    const s = fresh();
    const right = splitTab(s, s.focused, "right", "panel:review")!;
    expect(shape(s.root)).toBe("H([transcript,preview,code] [review])");
    splitTab(s, right, "bottom", "panel:review"); // alone in its group: no-op
    expect(shape(s.root)).toBe("H([transcript,preview,code] [review])");
    moveTab(s, "file:repo:r1:code", right);
    const below = splitTab(s, right, "bottom", "file:repo:r1:code")!;
    expect(shape(s.root)).toBe("H([transcript,preview] V([review] [code]))");
    closeTab(s, "file:repo:r1:code");
    expect(groups(s.root)).toHaveLength(2);
    expect(findGroup(s, below)).toBeUndefined();
    expect(shape(s.root)).toBe("H([transcript,preview] [review])");
  });

  it("flattens splits of the same direction", () => {
    const s = fresh();
    splitTab(s, s.focused, "right", "panel:review");
    splitTab(s, groupOfTab(s, "panel:transcript")!.id, "right", "file:repo:r1:code");
    expect((s.root as Split).children).toHaveLength(3);
    expect(shape(s.root)).toBe("H([transcript,preview] [code] [review])");
  });

  it("moving the last tab of a group removes the group", () => {
    const s = defaultState();
    const g2 = splitTab(s, s.focused, "left", "panel:preview")!;
    const first = groupOfTab(s, "panel:transcript")!.id;
    moveTab(s, "panel:preview", first);
    expect(findGroup(s, g2)).toBeUndefined();
    expect(shape(s.root)).toBe("[transcript,review,preview]");
    expect(s.focused).toBe(first);
  });

  it("never closes the transcript: it is where one talks to the agent", () => {
    const s = defaultState();
    for (const t of [...groups(s.root)[0]!.tabs]) closeTab(s, t.id);
    expect(shape(s.root)).toBe("[transcript]");
    openTab(s, file("x"));
    closeOthers(s, "file:repo:r1:x");
    expect(shape(s.root)).toBe("[transcript,x]");
    expect(groups(s.root)[0]!.active).toBe("file:repo:r1:x");
  });

  it("closing the group of the transcript moves it to another one", () => {
    const s = fresh();
    const g2 = splitTab(s, s.focused, "right", "panel:transcript")!;
    moveTab(s, "file:repo:r1:code", g2);
    closeGroup(s, g2);
    expect(shape(s.root)).toBe("[transcript,review,preview]");
  });

  it("closing any other group closes its tabs", () => {
    const s = fresh();
    closeGroup(s, splitTab(s, s.focused, "right", "panel:review")!);
    expect(shape(s.root)).toBe("[transcript,preview,code]");
  });

  it("gives the transcript back to a layout saved without it", () => {
    const s = defaultState();
    const g = groups(s.root)[0]!;
    g.tabs = [];
    g.active = null;
    const r = restore(JSON.parse(JSON.stringify(s)));
    expect(shape(r.root)).toBe("[transcript]");
    expect(groups(r.root)[0]!.active).toBe("panel:transcript");
  });

  it("activate focuses the group", () => {
    const s = fresh();
    const g2 = splitTab(s, s.focused, "right", "panel:review")!;
    activate(s, groupOfTab(s, "file:repo:r1:code")!.id, "file:repo:r1:code");
    expect(s.focused).not.toBe(g2);
  });

  it("restores a saved layout and rejects garbage", () => {
    const s = defaultState();
    splitTab(s, s.focused, "right", "panel:review");
    expect(shape(restore(JSON.parse(JSON.stringify(s))).root)).toBe(shape(s.root));
    expect(shape(restore({ root: { type: "split", children: [] } }).root)).toBe("[transcript,review,preview]");
    expect(shape(restore(null).root)).toBe("[transcript,review,preview]");
  });
});

describe("saved layouts from before the Code view was removed", () => {
  it("drops that tab and fixes the active one", () => {
    const s = defaultState();
    const g = groups(s.root)[0]!;
    g.tabs.splice(2, 0, { id: "panel:code", kind: "panel", panel: "code" } as never);
    g.active = "panel:code";
    const r = restore(JSON.parse(JSON.stringify(s)));
    expect(shape(r.root)).toBe("[transcript,review,preview]");
    expect(groups(r.root)[0]!.active).toBe("panel:transcript");
  });
});
