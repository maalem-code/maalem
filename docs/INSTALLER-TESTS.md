# Testing the installers (Windows and Linux)

CI installs the Windows `.exe` and the Linux AppImage, launches them and updates them. It does not see what a person sees, and the `.deb` and
the Windows `.zip` have only ever been **built**. This is the checklist to run them once by hand.
Write the result of each step (pass / fail and what you saw) in the table at the bottom, then commit it.

Download from <https://github.com/sntns/maalem/releases/latest>. The Windows and Linux files are not signed: expect the warnings below.

## What to check on every system

1. **Install** without errors.
2. **First launch:** a window opens within about 10 seconds and shows the workspace screen (or the sign-in page).
   It must not show a blank page or an error about the daemon.
3. **Sign-in:** the owner token is read from `<data>/owner.token` (Windows `%USERPROFILE%\.maalem`, Linux `~/.maalem`).
   You should arrive signed in as the owner without typing anything.
4. **Daemon:** `http://127.0.0.1:4317/` answers (open it in a browser: it shows the sign-in page, since the cookie is the app's).
5. **Workspace and repository:** create a workspace, add a local git repository with the folder picker, the tree appears.
6. **Agent:** start a session with *Claude Code* (needs `claude` credentials on the machine) or any other agent you declared;
   the first message goes through. If the agent is not found, the message must say so (no crash).
7. **Quit and relaunch:** the session is restored; the daemon does not stay running after quitting
   (Windows: Task Manager, no `bun.exe`; Linux: `pgrep -a bun`).
8. **Menu:** *Aide → Rechercher les mises à jour…* answers (up to date, or a newer release).

## Windows (`.exe`)

- SmartScreen: *More info → Run anyway*.
- The installer is NSIS: per-user install, a Start-menu entry, an uninstaller. Check the uninstaller removes the app but keeps `%USERPROFILE%\.maalem`.
- `git` must be on the PATH for repositories to open (Git for Windows). Without it the app must say so, not hang.
- Updates: the installer build updates in place (electron-updater); that is tested separately, see below.

## Linux

- **AppImage:** `chmod +x Maalem-*.AppImage && ./Maalem-*.AppImage`. On Ubuntu 22.04+ you may need `--no-sandbox` or
  `sudo sysctl kernel.apparmor_restrict_unprivileged_userns=0`; note it if so (it is a packaging decision to take).
  FUSE 2 (`libfuse2`) is needed to mount it.
- **deb:** `sudo apt install ./Maalem-*.deb`, launch from the application menu; `sudo apt remove maalem` removes it.
  A `.deb` does not update itself: it only shows a notice with the release page.

## Updates (needs two published releases)

Install the latest version, turn on `update.prerelease` in its settings, publish the next version as a pre-release, then use *Aide → Rechercher les mises à jour…*:
Windows installer and Linux AppImage download and restart on the new version; so does signed macOS; `.deb` and unsigned macOS only open the release page.

## Results

| System | Version | Install | Launch | Sign-in | Repo + session | Quit/relaunch | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Windows 11 `.exe` | 0.1.2 | | | | | | |
| Ubuntu AppImage | 0.1.2 | | | | | | |
| Ubuntu `.deb` | 0.1.2 | | | | | | |
