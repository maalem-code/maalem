import { afterEach, describe, expect, it, vi } from "vitest";
import { nativeAllowed, nativeBridge, nativeClicks, nativeShow, notificationId } from "./nativenotify";
import type { NotificationClick } from "./desktopnotify";

function bridge(permission = "granted") {
  const calls: [string, unknown][] = [];
  let listener: (e: unknown) => void = () => {};
  return {
    calls,
    emit: (e: unknown) => listener(e),
    isNativePlatform: () => true,
    isPluginAvailable: () => true,
    nativePromise: async <T,>(_plugin: string, method: string, options?: unknown) => {
      calls.push([method, options]);
      return { display: method === "requestPermissions" ? "granted" : permission } as T;
    },
    addListener: (_plugin: string, _event: string, cb: (e: unknown) => void) => void (listener = cb),
  };
}

afterEach(() => vi.unstubAllGlobals());

describe("native notifications", () => {
  it("is only there inside the app", () => {
    expect(nativeBridge()).toBeUndefined();
    const b = bridge();
    vi.stubGlobal("Capacitor", b);
    expect(nativeBridge()).toBe(b);
  });

  it("asks for the permission when the phone has not decided", async () => {
    const b = bridge("prompt");
    expect(await nativeAllowed(b)).toBe(true);
    expect(b.calls.map((c) => c[0])).toEqual(["checkPermissions", "requestPermissions"]);
    expect(await nativeAllowed(bridge("denied"))).toBe(false);
  });

  it("gives a session one stable 32-bit id", () => {
    expect(notificationId("abc")).toBe(notificationId("abc"));
    expect(notificationId("f".repeat(200))).toBeGreaterThan(0);
    expect(notificationId("f".repeat(200))).toBeLessThanOrEqual(2147483647);
  });

  it("answers a question from the notification's button, and opens the session from a tap", async () => {
    const b = bridge();
    const data = { session: "s1", permission: "p1", choices: { allow: "opt-yes" } };
    await nativeShow(b, "t", "body", [{ action: "allow", title: "Allow" }], data);
    expect(b.calls.map((c) => c[0])).toEqual(["registerActionTypes", "schedule"]);
    const clicks: NotificationClick[] = [];
    nativeClicks(b, (c) => clicks.push(c));
    b.emit({ actionId: "allow", notification: { extra: data } });
    b.emit({ actionId: "tap", notification: { extra: data } });
    expect(clicks).toEqual([
      { session: "s1", permission: "p1", optionId: "opt-yes" },
      { session: "s1", permission: "p1", optionId: undefined },
    ]);
  });
});
