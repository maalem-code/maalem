# Maalem for Android

A [Capacitor](https://capacitorjs.com) shell: an Android WebView on the hosted service (https://maalem.dev). The app holds no
copy of the interface, so it signs in like a browser and runs the build that matches the daemon; changing the interface
needs no new app.

## Build

Needs the Android SDK and a JDK 21 (`ANDROID_HOME`, `JAVA_HOME`), and `bun install` at the repository root.

```bash
cd packages/mobile
bun run apk        # debug APK: android/app/build/outputs/apk/debug/app-debug.apk
bun run android    # build and run on a device or an emulator
```

CI builds the same debug APK (`.github/workflows/android.yml`: on changes to this package, or by hand) and keeps it as an
artifact of the run. Each run signs with its own debug key: uninstall the previous app before installing another one.

`MAALEM_URL` points a build at another service, or straight at a daemon. It is written into the app by `cap sync`, which both
scripts run. To try a daemon of this computer from an emulator or a USB device:

```bash
adb reverse tcp:4317 tcp:4317
MAALEM_URL=http://localhost:4317 bun run android
```

## What the app adds to the web page

- The sign-in cookie is written when the app leaves the screen, so a killed app stays signed in.
- Notifications: a WebView has none, so the page uses Android's through Capacitor's bridge (`packages/ui/src/lib/nativenotify.ts`),
  with the *Allow once* / *Reject* buttons. Turn them on in Maalem's settings.
- GitHub's sign-in and the Web preview stay inside the app; other links, pull requests on github.com included, open in the
  phone's browser.
- The back button (or gesture) closes what is open (menu, page, session view, session), then puts the app in the background
  without closing it.

## Limits

- **Notifications only come while Android keeps the app alive.** There is no push: once the app is closed, or put to sleep by
  the system, nothing arrives. That needs Firebase Cloud Messaging and the service sending the pushes.
- No store release, no release signing: only debug APKs are built.
- Passkeys do not work in a WebView without further setup: sign in to GitHub with a password and a second factor.
- Android only.
