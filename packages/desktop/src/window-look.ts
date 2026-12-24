import type { BrowserWindowConstructorOptions } from "electron";

/** Does this page leave room for the window's own buttons and let the window be moved by its top? The interface comes from the daemon, which may be older than the app. */
export const drawsTitleBar = (html: string): boolean => /<meta[^>]*name="maalem-window"[^>]*content="[^"]*\btitlebar\b/.test(html);

/** On macOS the page goes up to the edges and the three buttons sit on it (`titleBarOverlay` tells the page where they are); elsewhere, or for a page that does not know, the system's title bar. */
export function windowLook(platform: NodeJS.Platform, html: string): BrowserWindowConstructorOptions {
  return platform === "darwin" && drawsTitleBar(html) ? { titleBarStyle: "hidden", titleBarOverlay: true, trafficLightPosition: { x: 14, y: 14 } } : {};
}
