import { describe, expect, test } from "bun:test";
import { NEWER_DATA_EXIT as DAEMONS } from "../../daemon/src/store/migrations.js";
import { actionOf, failurePage, NEWER_DATA_EXIT } from "./failure.js";

describe("the page shown without a daemon", () => {
  test("the daemon and the app agree on the code that means newer data", () => expect(NEWER_DATA_EXIT).toBe(DAEMONS));
  test("newer data: says so with this version, and offers to update rather than to try again", () => {
    const p = failurePage({ kind: "newer-data", version: "0.2.8" }, "en-US");
    expect(p).toContain("<title>Update Maalem</title>");
    expect(p).toContain("0.2.8");
    expect(p).toContain("https://maalem.invalid/update");
    expect(p).not.toContain("https://maalem.invalid/retry");
  });
  test("in the system's language", () => {
    expect(failurePage({ kind: "stopped", code: 1 }, "fr-FR")).toContain("Réessayer");
    expect(failurePage({ kind: "stopped", code: null }, "de")).toContain("Try again");
  });
  test("a reason is shown as text", () => expect(failurePage({ kind: "start", reason: `<img src=x onerror="1">` }, "en")).not.toContain("<img"));
  test("only its own links are orders", () => {
    expect(["update", "retry", "quit"].map((a) => actionOf(`https://maalem.invalid/${a}`))).toEqual(["update", "retry", "quit"]);
    expect(actionOf("https://maalem.invalid/other")).toBeUndefined();
    expect(actionOf("https://example.test/quit")).toBeUndefined();
  });
});
