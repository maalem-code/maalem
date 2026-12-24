import type { CapacitorConfig } from "@capacitor/cli";

// The app holds no copy of the interface: the WebView loads it from the hosted service, so it signs in
// with the same cookies as a browser and runs the build that matches the daemon.
// MAALEM_URL points a build at another service (or a daemon); it is written into the app by `cap sync`.
const url = new URL(process.env.MAALEM_URL || "https://maalem.dev");

const config: CapacitorConfig = {
  appId: "dev.maalem.app",
  appName: "Maalem",
  webDir: "www",
  server: {
    url: url.href,
    cleartext: url.protocol === "http:",
    // Pages that stay inside the app: GitHub's sign-in (the session cookie must land in this WebView)
    // and the Web preview's own origin. Any other address opens in the phone's browser.
    allowNavigation: ["github.com", `preview.${url.hostname}`],
    errorPath: "error.html",
  },
  plugins: {
    // Light icons: the interface is always dark
    SystemBars: { style: "DARK" },
    LocalNotifications: { smallIcon: "ic_stat_maalem" },
  },
};

export default config;
