# Releasing the desktop app

## What a release contains

`.github/workflows/release.yml` builds the Electron app natively on each OS and attaches the installers to a
**draft** GitHub pre-release:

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
git tag v0.3.0 && git push origin v0.3.0
```

The tag must be a plain `v1.2.3`, newer than every published release; the installers take their version from it. The workflow then:

1. runs the type check and the unit tests;
2. packages the app on each OS, signed if the repository has the secrets (below);
3. packages the same code as an older version too, installs it, and lets it **update for real** to the new one (`scripts/desktop-update-e2e.ts`).
   The versions already published are not tried;
4. checks that the files are complete and match the `latest*.yml` manifests (`scripts/release-desktop.ts check`);
5. creates a draft pre-release with generated notes.

You then publish in two steps. Publish the draft as a **pre-release**: only the apps with `update.prerelease` on are offered it. Once it has
proved itself, untick "pre-release" (`gh release edit v0.3.0 --prerelease=false --latest`): everybody gets the very same files, nothing is rebuilt.

**A bad release** cannot be taken back from the machines that have it, because the app never goes to a lower version. Delete it or turn it
back into a draft (`gh release edit v0.3.0 --draft`) so that nobody else gets it, then publish a higher version with the fix. Marking it as a
pre-release is not enough: the apps with `update.prerelease` on would still be offered it.

"Run workflow" on the *Release* workflow does steps 1 to 4 without a release (download the files from the run).
`Desktop build check` packages the Linux app on pull requests that touch what the app ships.

## Signing, and releasing from a fork

A fork can release as it is: push a tag there. Its app looks for updates in the fork, because the packaging takes the repository from
`GITHUB_REPOSITORY`. Signing depends only on the secrets of the
`release` environment (Settings → Environments):

| Platform | Secrets |
| --- | --- |
| macOS | `CSC_LINK` (the *Developer ID Application* certificate and its key, `.p12`, in base64), `CSC_KEY_PASSWORD`, `APPLE_API_KEY` (the content of the App Store Connect `.p8` key), `APPLE_API_KEY_ID`, `APPLE_API_ISSUER` |
| Windows | `WIN_CSC_LINK` (`.pfx` in base64), `WIN_CSC_KEY_PASSWORD` |

Put them in the **environment**, never in the repository's own secrets, which any pushed branch can read. Limit the environment to the tags `v*`,
give it a required reviewer, and add a tag ruleset for who may create `v*`. The workflow also refuses a tag that is not on the default branch.
"Run workflow" does not use the environment, so it always builds unsigned.

- All of a platform's secrets: signed, and notarized on macOS. The build fails if the result would not pass Gatekeeper.
- None: the build works, unsigned (ad hoc on macOS). Windows and Linux still update from inside the app; macOS only announces new versions.
- Some of them: the build fails, naming the missing ones. A release that silently lost its signature could not update the installed apps.

Keep a copy of the macOS certificate and its key outside GitHub, which never gives a secret back.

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
| macOS, signed with a Developer ID | same |
| macOS, signed ad hoc (no secrets) | a dialog opens the release page: macOS refuses to replace an app that has no stable signature |
| Linux `.deb` | a dialog opens the release page |

A release must be **published** (a draft is invisible to the updater) and contain the `latest*.yml` and `.blockmap` files; the workflow uploads them.
The app reads its own signature to know whether macOS will accept an update: Squirrel.Mac only takes one that meets the running app's designated
requirement, and an ad-hoc requirement names the exact build. An app signed ad hoc therefore needs one last manual download to reach a signed version.

Versions up to 0.2.3 quit without waiting for their daemon. Say in the notes of the next release: finish the running sessions before
updating, and if the page stays blank afterwards, quit Maalem and open it again.

`MAALEM_UPDATE_FEED=http://127.0.0.1:<port>` makes the older build of the update test take a local server for GitHub and answer its own dialogs.
Released builds ignore it (`package-old` alone sets `maalemUpdateTest`).

## Testing the installers

`docs/INSTALLER-TESTS.md` is the checklist (and the results table) for running the Windows and Linux installers once.

## Known limits

- **macOS is signed and notarized only on a `v*` tag** (secrets of the `release` environment). Manual runs and local builds are signed ad hoc:
  Gatekeeper says it cannot verify the developer (on macOS 15 and later: System Settings → Privacy & Security → Open Anyway, or
  `xattr -dr com.apple.quarantine Maalem.app`). Windows is not signed: SmartScreen warns (needs `WIN_CSC_LINK` / `WIN_CSC_KEY_PASSWORD`).
- No default icon (Electron's is used): add `build/icon.*` to `packages/desktop`.
- The update test skips macOS while the build is signed ad hoc, and never clicks the real dialogs (it answers them).
- The Claude agent needs **Node** on the machine (the adapter is a Node program) and a signed-in Claude Code.
- CI launches the Windows installer and the Linux AppImage; the `.deb` and the Windows `.zip` are only built, and no Intel Mac has run the app.
- The installers are big (about 300 MB of the Claude native binary per platform).
