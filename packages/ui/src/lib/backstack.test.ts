import { describe, expect, it } from "vitest";
import { createBackStack } from "./backstack";

/** A history that moves like a browser's: `go` lands later, `popstate` then fires. */
function fakeHistory() {
  const entries: unknown[] = [null];
  let at = 0;
  let pending: number | null = null;
  return {
    get state() {
      return entries[at];
    },
    get at() {
      return at;
    },
    pushState(data: unknown) {
      entries.splice(at + 1, entries.length, data);
      at++;
    },
    go(delta: number) {
      pending = delta;
    },
    /** The `go` in flight lands (or the person presses back). */
    land(popped: () => void, delta = pending!) {
      pending = null;
      at += delta;
      popped();
    },
  };
}

function setup() {
  const history = fakeHistory();
  const open: string[] = [];
  const closed: string[] = [];
  const stack = createBackStack(history, () => open.length, () => closed.push(open.pop()!));
  return { history, open, closed, stack };
}

describe("back stack", () => {
  it("keeps one entry per open layer and closes the top one on back", () => {
    const { history, open, closed, stack } = setup();
    open.push("session", "review");
    stack.sync();
    expect(history.at).toBe(2);
    history.land(stack.popped, -1);
    expect(closed).toEqual(["review"]);
    expect(history.at).toBe(1);
    history.land(stack.popped, -1);
    expect(closed).toEqual(["review", "session"]);
    expect(history.at).toBe(0);
  });

  it("gives its entry back when a layer is closed by hand, without closing another", () => {
    const { history, open, closed, stack } = setup();
    open.push("session", "menu");
    stack.sync();
    open.pop();
    stack.sync();
    open.push("sheet"); // opened before the history has moved
    stack.sync();
    history.land(stack.popped);
    expect(closed).toEqual([]);
    expect(history.at).toBe(2);
  });

  it("puts an entry back when closing a layer uncovers another", () => {
    const history = fakeHistory();
    let layer: "detail" | "files" | null = "detail";
    const closed: string[] = [];
    const stack = createBackStack(history, () => (layer ? 1 : 0), () => {
      closed.push(layer!);
      layer = layer === "detail" ? "files" : null;
    });
    stack.sync();
    history.land(stack.popped, -1);
    expect(closed).toEqual(["detail"]);
    expect(history.at).toBe(1);
  });

  it("keeps the entries of a reloaded page", () => {
    const history = fakeHistory();
    history.pushState({ mdepth: 1 });
    const stack = createBackStack(history, () => 1, () => {});
    stack.sync();
    expect(history.at).toBe(1);
  });
});
