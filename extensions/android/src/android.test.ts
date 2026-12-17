import { describe, expect, it } from "bun:test";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { findApks, inputText, isAvdName, isSerial, parseDevices, parseWmSize } from "./android.js";

describe("android helpers", () => {
  it("parses adb devices -l", () => {
    const out = "List of devices attached\nemulator-5554          device product:sdk model:sdk_gphone64_arm64 device:emu64a transport_id:1\nR58M123ABC             unauthorized usb:1-1 transport_id:2\n\n";
    expect(parseDevices(out)).toEqual([
      { serial: "emulator-5554", state: "device", model: "sdk_gphone64_arm64" },
      { serial: "R58M123ABC", state: "unauthorized" },
    ]);
    expect(parseDevices("List of devices attached\n")).toEqual([]);
    expect(parseDevices("* daemon started successfully\nList of devices attached\n")).toEqual([]);
  });
  it("parses wm size and prefers an override", () => {
    expect(parseWmSize("Physical size: 1080x2400\n")).toEqual({ width: 1080, height: 2400 });
    expect(parseWmSize("Physical size: 1080x2400\nOverride size: 720x1600\n")).toEqual({ width: 720, height: 1600 });
    expect(parseWmSize("nope")).toBeUndefined();
  });
  it("lets only plain characters through to `input text`", () => {
    expect(inputText("hello world")).toBe("hello%sworld");
    expect(inputText("a;rm -rf /;$(id)`x`'\"&|<>")).toBe("arm%s-rf%s/idx");
    expect(inputText("é\n\t")).toBe("");
    expect(inputText("x".repeat(900)).length).toBe(500);
  });
  it("validates serials and AVD names", () => {
    expect(isSerial("emulator-5554")).toBe(true);
    expect(isSerial("192.168.1.5:5555")).toBe(true);
    expect(isSerial("a; reboot")).toBe(false);
    expect(isSerial("")).toBe(false);
    expect(isAvdName("Pixel_6_API_35")).toBe(true);
    expect(isAvdName("../x")).toBe(false);
  });
  it("finds APKs, newest first, skipping node_modules", async () => {
    const d = await mkdtemp(path.join(os.tmpdir(), "maalem-apk-"));
    await mkdir(path.join(d, "app/build/outputs/apk/debug"), { recursive: true });
    await mkdir(path.join(d, "node_modules/x"), { recursive: true });
    await writeFile(path.join(d, "app/build/outputs/apk/debug/app-debug.apk"), "x");
    await writeFile(path.join(d, "node_modules/x/ignored.apk"), "x");
    const apks = await findApks([d]);
    expect(apks.map((a) => path.basename(a.path))).toEqual(["app-debug.apk"]);
  });
});
