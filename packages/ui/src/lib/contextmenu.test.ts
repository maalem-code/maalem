import { afterEach, describe, expect, it } from "vitest";
import { closeMenu, menu, movesMenu, openMenuUnder } from "./contextmenu";

const button = { getBoundingClientRect: () => ({ left: 10, bottom: 20 }) } as unknown as HTMLElement;
const click = () => openMenuUnder({ currentTarget: button, target: button, clientX: 0, clientY: 0, preventDefault() {}, stopPropagation() {} } as unknown as MouseEvent, [{ label: "one", action: () => {} }]);
const scroller = (...inside: unknown[]) => ({ contains: (n: unknown) => inside.includes(n) }) as unknown as Node;

describe("the menu under a button", () => {
  afterEach(closeMenu);
  it("opens under it and closes on a second click", () => {
    click();
    expect(menu.value).toMatchObject({ x: 10, y: 24, anchor: button });
    click();
    expect(menu.value).toBeNull();
  });
  it("goes with what scrolls its button, not with anything that scrolls", () => {
    click();
    expect(movesMenu(scroller(button))).toBe(true);
    expect(movesMenu(scroller())).toBe(false);
  });
});
