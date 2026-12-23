import { readUiFile, UI_DIST } from "../ui-files.js";
import type { Handlers } from "./types.js";

/** The UI build, over the page's own channel: how a page that came through the hosted service gets the daemon's own version of the interface. */
export const uiHandlers: Handlers<"ui_file"> = {
  async ui_file(m, { reply }) {
    const f = await readUiFile(UI_DIST, m.path);
    reply(f ? { t: "ui_file", path: m.path, found: true, mime: f.mime, data: f.data.toString("base64") } : { t: "ui_file", path: m.path, found: false });
  },
};
