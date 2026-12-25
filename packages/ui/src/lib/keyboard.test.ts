import { describe, expect, it } from "vitest";
import { appHeight } from "./keyboard";

const open = { editing: true, layout: 850, visible: 480, scale: 1 };

describe("appHeight", () => {
  it("takes what the keyboard leaves", () => expect(appHeight(open)).toBe(480));
  it("goes back to the whole screen once no field has the focus, whatever the browser still reports", () =>
    expect(appHeight({ ...open, editing: false })).toBeUndefined());
  it("ignores a toolbar", () => expect(appHeight({ ...open, visible: 800 })).toBeUndefined());
  it("leaves a pinched page alone", () => expect(appHeight({ ...open, scale: 2 })).toBeUndefined());
});
