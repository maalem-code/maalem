# Releasing the desktop app

## What a release contains

`.github/workflows/release.yml` builds the Electron app natively on four runners and attaches the installers to a
**draft** GitHub release:

| OS | Files |
| --- | --- |
| macOS (arm64, x64) | `.dmg`, `.zip` |
| Linux (x64) | `.AppImage`, `.deb` |
| Windows (x64) | `.exe` installer (NSIS), `.zip` |

The app is the Electron shell plus, in its `resources/`: the daemon bundled for Bun (`daemon/daemon.js`), the Claude
adapter with its dependencies (`daemon/node_modules`), the built UI (`ui/`) and a Bun binary (`bun`). The staging is done
by `scripts/stage-desktop.ts`; the packaging by electron-builder (`packages/desktop/package.json`, `build`).

## Cutting a release

```bash
# 1. update the version if you want package.json to match (the installers take the version from the tag anyway)
git tag v0.1.0 && git push origin v0.1.0
```

Pushing the tag builds everything and creates the draft release with generated notes; review it, then publish it.
"Run workflow" on the *Release* workflow builds the same files without a release (download them from the run).
`Desktop build check` packages the Linux app on pull requests that touch what the app ships.

## Build locally

```bash
bun install && bun run build:ui
cd packages/desktop
bun run pack     # unpacked app in release/ (fast, for testing)
bun run dist     # installers for the current OS
```

## Updates of the installed app

The desktop app looks for a newer GitHub release at startup (after 15 s) and every 6 hours, and from *Aide → Rechercher les mises à jour…*.
The application settings `update.autoCheck` (default on) and `update.prerelease` (default off) control it; both live in the daemon's settings page.

| Installation | What happens |
| --- | --- |
| Windows installer | download and install from inside the app |
| Linux AppImage | same |
| macOS, signed | same |
| macOS, unsigned (today) | a dialog opens the release page: macOS refuses to replace an unsigned app by itself |
| Linux `.deb` | a dialog opens the release page |

A release must be **published** (a draft is invisible to the updater) and contain the `latest*.yml` and `.blockmap` files; the workflow uploads them.
Once signing secrets exist, build with `-c.extraMetadata.maalemSigned=true` so that macOS switches to in-app updates.

## Testing the installers

`docs/INSTALLER-TESTS.md` is the checklist (and the results table) for running the Windows and Linux installers once.

## Known limits

- **Not signed.** macOS Gatekeeper will say the app is damaged or from an unidentified developer (right-click → Open, or
  `xattr -dr com.apple.quarantine Maalem.app`); Windows SmartScreen warns. Signing needs secrets that are not set up:
  macOS `CSC_LINK` / `CSC_KEY_PASSWORD` plus `APPLE_ID` / `APPLE_APP_SPECIFIC_PASSWORD` / `APPLE_TEAM_ID` (notarization),
  Windows `WIN_CSC_LINK` / `WIN_CSC_KEY_PASSWORD`; then drop `CSC_IDENTITY_AUTO_DISCOVERY: "false"` from the workflow.
- No default icon (Electron's is used): add `build/icon.*` to `packages/desktop`.
- The in-app update flow (download, install, restart) has not been run against a real published release yet: only the version logic and the metadata files are tested.
- The Claude agent needs **Node** on the machine (the adapter is a Node program) and a signed-in Claude Code.
- Only the **macOS arm64** package was built and run here. The other three targets are configured but untested until
  the first workflow run; the Windows build in particular is unverified.
- The installers are big (about 300 MB of the Claude native binary per platform).
