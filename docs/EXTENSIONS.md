# Extensions

Maalem is customised through extensions. Claude Code (an agent) and the Android emulator (a Preview tab) are
extensions themselves: they use the same API as any third-party one.

## Layout

```
extensions/
  api/          @maalem/ext-api: the types an extension is written against
  claude-code/  agent: Claude Code through its ACP adapter
  acp-custom/   agents: any ACP-speaking CLI, declared in config.json
  android/      Preview tab: adb + emulator (daemon half and UI half)
  vm/           Preview tab: screen (VNC) and serial consoles of running QEMU machines (admins only)
  terminal/     Preview tab: a shell (pty) in the session's worktree, xterm.js (admins only, not confined)
  git/          Activity bar icon: commit graph of the workspace repositories, messages, diffs, blame
  forge/        shared library (not an extension): pull request model, daemon handlers, the panel
  github/       Activity bar icon: pull requests through the `gh` CLI
  gitlab/       Activity bar icon: merge requests through the GitLab REST API
```

An extension has up to two halves:

- **daemon half** (`DaemonExtension`): runs inside the daemon process. Contributes agents, message handlers and HTTP routes.
- **UI half** (`UiExtension`): runs in the browser. Contributes Preview tabs, talks to its daemon half.

## Contribution points

| Where | What | How |
| --- | --- | --- |
| daemon | agent | `agents: [AgentProvider]`: id, label, `launch({cwd})` (command + args + env), optional `availability()`, `clientCapabilities`, `quota` |
| daemon | settings | `settings: [SettingDef]`: typed settings (boolean, number, string, enum) shown in the settings page; keys start with `<id>.`; read in the UI with `api.setting(key)` |
| daemon | messages | `handlers: { type: (data, req) => … }`, answered with `req.reply(type, data)` |
| daemon | scope | in a handler, `req.repos()` and `req.sessionDirs(id)` return only the page's workspace (`req.workspaceId`); `req.delivery(repoId, branch)` applies the checks gate and writes the audit entry when an action lands a branch |
| daemon | HTTP | `routes: { name: (req, res, user) => … }` served at `GET /api/ext/<id>/<name>` (authenticated) |
| UI | Preview tab | `api.previewTab({ id, label, component, order })`: for what belongs to the selected session |
| Daemon | Preview tab relevance | `previews: { <tab id>: (dirs) => boolean }`: a tab with nothing to show for the session is hidden, unless its agent asks for it; without a detector it is always shown |
| UI | Activity bar icon | `api.activityItem({ id, label, icon, order, panel, view, badge })`: an icon in the narrow bar on the left, for what belongs to the workspace. `panel` (compact list) shows in the side panel, `view` (full page) in the main area; with only a `view` the side panel is left alone. `icon` is a name from the host's set (`git-branch`, `git-pull-request`, `git-merge`, `smartphone`, `package`, `puzzle`…), `badge` a reactive number. `api.openView()` opens the view from the panel. The reader can reorder (drag), hide (right-click) and jump with ⌘/Ctrl+1…9 |
| UI | channel | `api.send(type, data)` / `api.on(type, handler)` |

The UI never talks to an extension other than through the generic `{ t: "ext", ext, type, data }` message, so the
protocol does not change when an extension is added. An agent must speak ACP over stdio; nothing else is assumed.
Sessions remember their agent (`sessions.agent`); sessions from before extensions are Claude Code.

## GitHub and GitLab

Both are thin adapters (`ForgeAdapter`, `extensions/forge/src/model.ts`) behind the same daemon handlers and the same panel.
- **GitHub** uses `gh api` on the daemon's machine: sign in there with `gh auth login`. Nothing is stored by Maalem.
- **GitLab** uses the REST API with a personal access token (scope `api`) in the daemon's environment: `GITLAB_TOKEN=... bun run start`.
  Self-hosted instances must be listed: `"extensions": { "config": { "gitlab": { "hosts": ["git.example.org"] } } }`.
  GitLab has no "request changes" verdict (the button is hidden) and no rebase merge.
- Everyone signed in can read, comment (also on diff lines) and approve; merging and closing are admin-only. All of it acts with the
  machine's account, so comments are signed with the person's name ("Posté depuis Maalem par ...").

## Enabling and disabling

`<data dir>/config.json` (default `~/.maalem/config.json`), read when the daemon starts:

```json
{
  "extensions": {
    "disable": ["android"],
    "external": ["my-extension"],
    "config": {
      "acp-custom": {
        "agents": [{ "id": "gemini", "label": "Gemini CLI", "command": "gemini", "args": ["--experimental-acp"] }]
      }
    }
  }
}
```

`bun run e2e:acp-agent` is a working example: it declares `packages/daemon/fixtures/scripted-agent.ts` (a minimal ACP agent with no model) and drives a full session through it. Built-in extensions load unless listed in `disable`. The loaded extensions and their agents are listed in the Team page.

## Built-in extensions

Create `extensions/<id>/` with a `package.json` (exports `./daemon`, and `./ui` if it has a UI half), add it to the
daemon's dependencies and to `packages/daemon/src/builtin.ts` (and `packages/ui/src/extensions/builtin.ts` for the UI
half). Run `bun install`. UI code may import the app's `@/components/ui/*` and `@/lib/utils`; Tailwind scans `extensions/`.

## External extensions

Folder `<data dir>/extensions/<id>/`:

```
manifest.json   { "id", "name", "version", "description"?, "daemon"?: "daemon.mjs", "ui"?: "ui.js" }
daemon.mjs      default export of a DaemonExtension (plain JavaScript)
ui.js           default export of a UiExtension; gets Vue from `api.vue` (it cannot import "vue")
```

A working example is in [`docs/examples/hello-extension`](examples/hello-extension).

**Trust model.** The daemon half runs with the daemon's privileges (files, processes, network, the data directory);
the UI half runs in the signed-in user's page. Nothing is sandboxed. An external extension is therefore only
loaded when its id is listed in `extensions.external`, which only someone with access to the daemon's machine can do.
Only install code you would run yourself. A failing extension is reported (with its error) and skipped; it does not stop the daemon.

## Not built yet

Extension-contributed commands, editor tabs or event renderers; icons for the activity bar beyond the host's set; hot reload (restart the daemon);
install/update from a registry; sandboxing; per-extension permissions.
