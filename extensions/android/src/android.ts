import { execFile, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

/**
 * Android emulator and device control through the SDK's own tools (`adb`, `emulator`).
 * Nothing here builds a shell command line: every argument is passed as an argv entry, and what ends up
 * in `adb shell` (text to type, keys) goes through a whitelist.
 */

export interface AndroidDevice {
  serial: string;
  state: string;
  model?: string;
  /** Name of the AVD behind an emulator. */
  avd?: string;
  /** Screen size in pixels, once the device answered. */
  width?: number;
  height?: number;
  /** Fully booted (`sys.boot_completed`). */
  booted?: boolean;
}
export interface AndroidStatus {
  available: boolean;
  reason?: string;
  avds: string[];
  devices: AndroidDevice[];
}

const SERIAL = /^[A-Za-z0-9._:-]{1,64}$/;
const AVD_NAME = /^[A-Za-z0-9._-]{1,64}$/;
export const isSerial = (s: string) => SERIAL.test(s);
export const isAvdName = (s: string) => AVD_NAME.test(s);

export function sdkRoot(env = process.env, home = os.homedir()): string | undefined {
  const cands = [env.ANDROID_HOME, env.ANDROID_SDK_ROOT, path.join(home, "Library/Android/sdk"), path.join(home, "Android/Sdk"), path.join(home, "AppData/Local/Android/Sdk")];
  return cands.find((c): c is string => !!c && existsSync(path.join(c, "platform-tools")));
}
const tool = (sub: string, name: string) => {
  const root = sdkRoot();
  const exe = root && [path.join(root, sub, name), path.join(root, sub, `${name}.exe`)].find((p) => existsSync(p));
  return exe;
};
const adbBin = () => tool("platform-tools", "adb");
const emulatorBin = () => tool("emulator", "emulator");

function run(file: string, args: string[], timeout = 10_000) {
  return new Promise<string>((resolve, reject) => {
    execFile(file, args, { timeout, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) reject(new Error((stderr || err.message).toString().trim().split("\n").slice(-2).join(" ")));
      else resolve(stdout);
    });
  });
}
const adb = (serial: string | null, args: string[], timeout?: number) => {
  const bin = adbBin();
  if (!bin) throw new Error("adb not found (set ANDROID_HOME)");
  return run(bin, serial ? ["-s", serial, ...args] : args, timeout);
};

/** `adb devices -l` output. */
export function parseDevices(out: string): AndroidDevice[] {
  return out
    .split("\n")
    .slice(1)
    .flatMap((line) => {
      const m = /^(\S+)\s+(device|offline|unauthorized|authorizing|bootloader)\b(.*)$/.exec(line.trim());
      if (!m) return [];
      const model = /\bmodel:(\S+)/.exec(m[3]!)?.[1];
      return [{ serial: m[1]!, state: m[2]!, ...(model ? { model } : {}) }];
    });
}
/** `wm size` output: "Physical size: 1080x2400" (an "Override size" line wins when present). */
export function parseWmSize(out: string): { width: number; height: number } | undefined {
  const all = [...out.matchAll(/(Physical|Override) size:\s*(\d+)x(\d+)/g)];
  const m = all.find((x) => x[1] === "Override") ?? all[0];
  return m ? { width: Number(m[2]), height: Number(m[3]) } : undefined;
}

const sizes = new Map<string, { width: number; height: number }>();
const avdNames = new Map<string, string>();

export async function androidStatus(): Promise<AndroidStatus> {
  const bin = adbBin();
  if (!bin) return { available: false, reason: "Android SDK introuvable sur cette machine (ANDROID_HOME).", avds: [], devices: [] };
  const emu = emulatorBin();
  const [avds, devs] = await Promise.all([
    emu ? run(emu, ["-list-avds"], 8000).then((o) => o.split("\n").map((l) => l.trim()).filter(isAvdName), () => [] as string[]) : Promise.resolve([] as string[]),
    adb(null, ["devices", "-l"], 8000).then(parseDevices, () => [] as AndroidDevice[]),
  ]);
  const devices = await Promise.all(
    devs.map(async (d) => {
      if (d.state !== "device") return d;
      const out: AndroidDevice = { ...d };
      if (d.serial.startsWith("emulator-")) {
        if (!avdNames.has(d.serial)) {
          const name = (await adb(d.serial, ["emu", "avd", "name"], 4000).catch(() => "")).split("\n")[0]?.trim();
          if (name && isAvdName(name)) avdNames.set(d.serial, name);
        }
        const n = avdNames.get(d.serial);
        if (n) out.avd = n;
      }
      out.booted = (await adb(d.serial, ["shell", "getprop", "sys.boot_completed"], 4000).catch(() => "")).trim() === "1";
      if (out.booted) {
        if (!sizes.has(d.serial)) {
          const sz = parseWmSize(await adb(d.serial, ["shell", "wm", "size"], 4000).catch(() => ""));
          if (sz) sizes.set(d.serial, sz);
        }
        Object.assign(out, sizes.get(d.serial));
      }
      return out;
    }),
  );
  return { available: true, avds, devices };
}

/** Boot an AVD headless, detached so it outlives a daemon restart. Refuses an AVD that already runs. */
export async function startEmulator(avd: string): Promise<void> {
  if (!isAvdName(avd)) throw new Error("invalid AVD name");
  const emu = emulatorBin();
  if (!emu) throw new Error("emulator not found in the Android SDK");
  const st = await androidStatus();
  if (!st.avds.includes(avd)) throw new Error(`unknown AVD "${avd}"`);
  if (st.devices.some((d) => d.avd === avd)) throw new Error(`AVD "${avd}" is already running`);
  const child = spawn(emu, ["-avd", avd, "-no-window", "-no-audio", "-no-boot-anim", "-no-snapshot-save"], { detached: true, stdio: "ignore" });
  child.on("error", () => {});
  child.unref();
}
export async function stopEmulator(serial: string): Promise<void> {
  if (!isSerial(serial) || !serial.startsWith("emulator-")) throw new Error("only emulators can be stopped from here");
  await adb(serial, ["emu", "kill"], 8000);
  avdNames.delete(serial);
  sizes.delete(serial);
}

const inflight = new Map<string, Promise<Buffer>>();
/** One PNG of the screen. Concurrent callers share the capture in flight. */
export function screenshot(serial: string): Promise<Buffer> {
  if (!isSerial(serial)) return Promise.reject(new Error("invalid serial"));
  const bin = adbBin();
  if (!bin) return Promise.reject(new Error("adb not found"));
  let p = inflight.get(serial);
  if (!p) {
    p = new Promise<Buffer>((resolve, reject) => {
      execFile(bin, ["-s", serial, "exec-out", "screencap", "-p"], { encoding: "buffer", timeout: 10_000, maxBuffer: 32 * 1024 * 1024 }, (err, stdout) => {
        if (err || stdout.length < 8) reject(new Error("screen capture failed"));
        else resolve(stdout);
      });
    }).finally(() => inflight.delete(serial));
    inflight.set(serial, p);
  }
  return p;
}

export const KEYS = { back: 4, home: 3, recents: 187, power: 26, volume_up: 24, volume_down: 25, enter: 66, delete: 67, tab: 61, menu: 82 } as const;
export type KeyName = keyof typeof KEYS;

/** What `adb shell input text` can carry safely: it goes through a shell on the device, so only plain characters pass (space becomes %s). */
export function inputText(text: string): string {
  return [...text.slice(0, 500)]
    .filter((c) => /[A-Za-z0-9 .,_@:/+=-]/.test(c))
    .join("")
    .replace(/ /g, "%s");
}

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
async function sizeOf(serial: string) {
  let s = sizes.get(serial);
  if (!s) {
    s = parseWmSize(await adb(serial, ["shell", "wm", "size"], 4000));
    if (!s) throw new Error("unknown screen size");
    sizes.set(serial, s);
  }
  return s;
}

export type AndroidInput =
  | { kind: "tap"; x: number; y: number }
  | { kind: "swipe"; x: number; y: number; x2: number; y2: number; ms?: number }
  | { kind: "key"; key: KeyName }
  | { kind: "text"; text: string };

/** Coordinates are fractions of the screen (0 to 1): the client does not need to know the device resolution. */
export async function sendInput(serial: string, i: AndroidInput): Promise<void> {
  if (!isSerial(serial)) throw new Error("invalid serial");
  switch (i.kind) {
    case "tap": {
      const s = await sizeOf(serial);
      await adb(serial, ["shell", "input", "tap", String(Math.round(clamp01(i.x) * (s.width - 1))), String(Math.round(clamp01(i.y) * (s.height - 1)))]);
      return;
    }
    case "swipe": {
      const s = await sizeOf(serial);
      const px = (v: number, max: number) => String(Math.round(clamp01(v) * (max - 1)));
      await adb(serial, ["shell", "input", "swipe", px(i.x, s.width), px(i.y, s.height), px(i.x2, s.width), px(i.y2, s.height), String(Math.min(2000, Math.max(50, Math.round(i.ms ?? 250))))]);
      return;
    }
    case "key":
      await adb(serial, ["shell", "input", "keyevent", String(KEYS[i.key])]);
      return;
    case "text": {
      const t = inputText(i.text);
      if (t) await adb(serial, ["shell", "input", "text", t]);
      return;
    }
  }
}

export async function openUrl(serial: string, url: string): Promise<void> {
  if (!isSerial(serial)) throw new Error("invalid serial");
  if (!/^https?:\/\/[^\s'"`\\$;&|<>()]{1,1000}$/i.test(url)) throw new Error("only plain http(s) URLs can be opened");
  await adb(serial, ["shell", "am", "start", "-a", "android.intent.action.VIEW", "-d", url]);
}
export async function installApk(serial: string, apk: string): Promise<string> {
  if (!isSerial(serial)) throw new Error("invalid serial");
  if (!apk.toLowerCase().endsWith(".apk")) throw new Error("not an APK");
  return (await adb(serial, ["install", "-r", "-t", apk], 180_000)).trim().split("\n").pop() ?? "";
}
export async function logcat(serial: string): Promise<string> {
  if (!isSerial(serial)) throw new Error("invalid serial");
  return adb(serial, ["logcat", "-d", "-t", "300", "-v", "brief"], 8000);
}

export interface ApkFile {
  path: string;
  size: number;
  mtime: number;
}
/** APK files under the given directories (build outputs), newest first. */
export async function findApks(dirs: string[], limit = 40): Promise<ApkFile[]> {
  const found: ApkFile[] = [];
  const skip = new Set([".git", "node_modules", ".gradle", ".idea"]);
  async function walk(dir: string, depth: number) {
    if (depth > 9 || found.length > 400) return;
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (!skip.has(e.name)) await walk(p, depth + 1);
      } else if (e.isFile() && e.name.toLowerCase().endsWith(".apk")) {
        const st = await stat(p).catch(() => null);
        if (st) found.push({ path: p, size: st.size, mtime: st.mtimeMs });
      }
    }
  }
  for (const d of dirs) await walk(d, 0);
  return found.sort((a, b) => b.mtime - a.mtime).slice(0, limit);
}
