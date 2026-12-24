import { existsSync } from "node:fs";
import { realpath } from "node:fs/promises";
import path from "node:path";
import { defineExtension } from "@maalem/ext-api";
import { z } from "zod";
import { androidStatus, findApks, installApk, isSerial, logcat, openUrl, screenshot, sendInput, startEmulator, stopEmulator } from "./android.js";

async function isAndroidProject(dirs: string[]): Promise<boolean> {
  const marks = ["AndroidManifest.xml", "src/main/AndroidManifest.xml", "app/src/main/AndroidManifest.xml", "android/app/src/main/AndroidManifest.xml"];
  return dirs.some((d) => marks.some((m) => existsSync(path.join(d, m))));
}

const Serial = z.object({ serial: z.string().max(64) });
const Input = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("tap"), x: z.number().min(0).max(1), y: z.number().min(0).max(1) }),
  z.object({ kind: z.literal("swipe"), x: z.number().min(0).max(1), y: z.number().min(0).max(1), x2: z.number().min(0).max(1), y2: z.number().min(0).max(1), ms: z.number().min(50).max(2000).optional() }),
  z.object({ kind: z.literal("key"), key: z.enum(["back", "home", "recents", "power", "volume_up", "volume_down", "enter", "delete", "tab", "menu"]) }),
  z.object({ kind: z.literal("text"), text: z.string().max(500) }),
]);

/**
 * Android emulator and devices of the daemon's machine (adb): list, boot and stop AVDs, live screen, touch,
 * keys, text, URLs, APK install (confined to the session's worktrees), logcat.
 * Coordinates are fractions of the screen (0 to 1). Messages: type -> data, see the handlers.
 */
export default defineExtension({
  id: "android",
  name: "Android emulator",
  version: "0.1.0",
  description: "Preview → Android: run and drive an emulator or device from the browser.",
  activate(ctx) {
    return {
      // a device or emulator already there, or a project one would build for Android
      previews: { android: async (dirs) => (await isAndroidProject(dirs)) || (await androidStatus()).devices.length > 0 },
      handlers: {
        scan: async (_d, req) => req.reply("status", await androidStatus()),
        start: async (d, req) => {
          const { avd } = z.object({ avd: z.string().max(64) }).parse(d);
          await startEmulator(avd);
          req.reply("result", { ok: true, message: `Starting ${avd}…` });
        },
        stop: async (d, req) => {
          await stopEmulator(Serial.parse(d).serial);
          req.reply("status", await androidStatus());
        },
        // one frame over the page's own connection: an <img> or fetch from the page would not reach a daemon behind WebRTC
        screen: async (d, req) => {
          const { serial } = Serial.parse(d);
          try {
            req.reply("frame", { serial, png: (await screenshot(serial)).toString("base64") });
          } catch (e) {
            req.reply("frame", { serial, error: e instanceof Error ? e.message : String(e) });
          }
        },
        input: async (d) => {
          const { serial, input } = z.object({ serial: z.string().max(64), input: Input }).parse(d);
          await sendInput(serial, input);
        },
        open_url: async (d) => {
          const { serial, url } = z.object({ serial: z.string().max(64), url: z.string().max(1100) }).parse(d);
          await openUrl(serial, url);
        },
        logcat: async (d, req) => {
          const { serial } = Serial.parse(d);
          req.reply("log", { serial, text: await logcat(serial) });
        },
        apks: async (d, req) => {
          const { session } = z.object({ session: z.string().max(80) }).parse(d);
          req.reply("apks", { session, apks: await findApks(req.sessionDirs(session)) });
        },
        install: async (d, req) => {
          const { session, serial, path: p } = z.object({ session: z.string().max(80), serial: z.string().max(64), path: z.string().max(2000) }).parse(d);
          // only what the session built: real paths, so a symlink inside a worktree cannot lead out of it
          const apk = await realpath(p).catch(() => {
            throw new Error("APK not found");
          });
          const roots = await Promise.all(req.sessionDirs(session).map((x) => realpath(x).catch(() => x)));
          if (!roots.some((x) => apk.startsWith(x + path.sep))) throw new Error("this APK is not inside the session's worktrees");
          const out = await installApk(serial, apk);
          const ok = /success/i.test(out);
          req.reply("result", { ok, message: ok ? `${path.basename(apk)} installed` : out });
        },
      },
      routes: {
        // GET /api/ext/android/screen?serial=emulator-5554 → PNG
        screen: async (req, res) => {
          const serial = new URL(req.url ?? "", "http://x").searchParams.get("serial") ?? "";
          if (!isSerial(serial)) return void res.writeHead(400).end("invalid serial");
          try {
            res.writeHead(200, { "content-type": "image/png", "cache-control": "no-store" }).end(await screenshot(serial));
          } catch (e) {
            res.writeHead(502, { "content-type": "application/json" }).end(JSON.stringify({ error: e instanceof Error ? e.message : String(e) }));
          }
        },
      },
    };
  },
});
