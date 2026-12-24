import type { miscFr } from "./misc.fr";

/** English messages of the "misc" area: same shape as the French file. */
export const miscEn: typeof miscFr = {
  preview: {
    all: "Show all panels (+{n})",
    useful: "Only useful panels",
    agentShows: "The agent opened the {panel} panel",
    open: "Open",
    noteShown: "Agent opened the {panel} preview {url}",
    noteHidden: "Agent hid the {panel} preview",
  },
  services: {
    sessionServers: "Servers started by this session",
    rescan: "Rescan",
    sessionServersHint: "Listening processes whose working directory is inside the session's worktrees. Refreshed every 5 seconds.",
    scanning: "Scanning…",
    nothingListening: "Nothing is listening yet. Ask the agent to start the app (or a dev server).",
    webPreview: "Web preview",
    apiClient: "API client",
    web: "Web",
    api: "API",
    showOtherPorts: "Show other local ports ({count})",
    hideOtherPorts: "Hide other local ports ({count})",
    docker: "Docker containers",
    dockerUnavailable: "Docker unavailable: {reason}.",
    dockerHint: "Tied to the session: compose project or bind mount in its worktrees. Only these can have their logs read or be controlled from here.",
    noContainers: "No container started from this session.",
    logs: "Logs",
    start: "Start",
    stop: "Stop",
    restart: "Restart",
    showOtherContainers: "Show other containers on this machine ({count}, read-only)",
    hideOtherContainers: "Hide other containers on this machine ({count}, read-only)"
  },
  apiClient: {
    sourcePlaceholder: "openapi.yaml or http://127.0.0.1:3000/openapi.json",
    loadSpec: "Load specification",
    specHint: "A file in the worktree (JSON or YAML, OpenAPI 3 or Swagger 2), or a local URL. Without a specification, type a request by hand.",
    filterPlaceholder: "Filter operations…",
    otherTag: "Other",
    history: "History",
    noRequests: "No request sent.",
    server: "Server",
    send: "Send",
    missingPathParams: "Path parameter(s) to fill in: {names}",
    headerPlaceholder: "Header",
    headerValuePlaceholder: "value (e.g. Bearer …)",
    addHeader: "Header",
    bodyPlaceholder: "Request body (JSON…)",
    localOnly: "Requests are sent by the daemon and only reach this machine (localhost, 127.x.x.x). Redirects are not followed. Authentication headers are not kept in the history.",
    responseHere: "The response will appear here.",
    showHeaders: "Show headers ({count})",
    hideHeaders: "Hide headers ({count})",
    binary: "Binary response, not shown.",
    truncated: "Response truncated at 2 MB.",
    emptyBody: "(empty body)",
    bytes: "{n} B",
    kilobytes: "{n} KB"
  },
  webPreview: {
    proxied: "Served from the daemon's machine, through your connection to it.",
    invalidAddress: "Invalid address.",
    localOnly: "Only local addresses (localhost, 127.x.x.x) are shown here.",
    selfOrigin: "That is Maalem's own address: pick the application's server.",
    reload: "Reload",
    openInTab: "Open in a tab",
    pickServer: "Pick a server in the Services tab, or type a local address.",
    frameTitle: "Application preview",
    footer: "The preview loads the server from your browser: when remote, forward the port (e.g. {code}). If the page refuses to be framed, use \"Open in a tab\"."
  },
  settingsView: {
    title: "Settings",
    intro: "Default, then the application, then you, then the workspace: the value closest to the work wins.",
    tabs: {
      user: {
        label: "User",
        hint: "Your preferences, across all workspaces and all your devices."
      },
      workspace: {
        label: "Workspace",
        hint: "Specific to the open workspace: they take precedence over yours. Admins only."
      },
      application: {
        label: "Application",
        hint: "For the whole installation (the daemon): defaults for everyone. Admins only."
      }
    },
    search: "Search settings",
    openWorkspace: "Open a workspace to set its settings.",
    adminOnly: "Only administrators change these settings. You see them as they are.",
    noneMatch: "No matching setting.",
    noneAtLevel: "No setting at this level.",
    modifiedHere: "Modified at this level",
    resetTitle: "Back to the inherited value",
    reset: "reset",
    overridden: "Overridden by the workspace \"{name}\".",
    yes: "Yes",
    no: "No"
  },
  settingCategories: {
    appearance: "Appearance",
    sessions: "Sessions",
    review: "Review",
    coordination: "Coordination",
    checks: "Checks",
    budgets: "Budgets",
    security: "Security",
    updates: "Updates",
    preview: "Preview"
  },
  settingDefs: {
    preview: { tabs: { label: "Preview tabs", description: "The Preview tabs shown for this workspace, comma-separated (services, web, api, ext:<extension>:<tab>). Empty: all of them. Easier to set from the workspace page." } },
    git: { pollSeconds: { label: "Git graph refresh", description: "Interval, in seconds, between two reads of the history while the Git tab is visible." } },
    github: { pollSeconds: { label: "GitHub refresh", description: "Interval, in seconds, between two reads of the list and of the open request while the tab is visible (mind the API's rate limits)." } },
    gitlab: { pollSeconds: { label: "GitLab refresh", description: "Interval, in seconds, between two reads of the list and of the open request while the tab is visible (mind the API's rate limits)." } },
    ui: {
      zoom: {
        label: "Interface zoom",
        description: "Scale of all text and spacing, as a percentage."
      },
      codeFontFamily: {
        label: "Code font",
        description: "Monospace font for code and diffs (for example \"JetBrains Mono\"). Empty: Geist Mono. It must be installed on your machine."
      },
      language: {
        label: "Interface language",
        description: "Language of menus and messages. Default: English. \"Automatic\" follows the browser's. Texts that are not translated yet stay in French.",
        options: {
          auto: "Automatic",
          fr: "Français",
          en: "English"
        }
      },
      notifications: {
        label: "Desktop notifications",
        description: "Show a notification when a session waits for your approval, fails or finishes a turn, if you are not looking at it. The browser or the app asks for permission the first time."
      }
    },
    sessions: {
      defaultMode: {
        label: "Default permission mode",
        description: "The mode a session starts in. It does not change a session whose mode was already chosen. Modes that act without asking concern every member: only an admin sets this.",
        options: {
          default: "Manual (ask)",
          acceptEdits: "Accept edits",
          plan: "Plan",
          auto: "Auto",
          bypassPermissions: "Allow everything"
        }
      },
      resumeOnStart: {
        label: "Resume sessions at start",
        description: "When the daemon restarts, brings back the agent of this workspace's sessions that were active when it stopped (at most 8, the most recent). Otherwise they stay suspended until the next message."
      },
      defaultAgent: {
        label: "Default agent",
        description: "The agent preselected when creating a session (an identifier provided by an extension, for example claude-code)."
      }
    },
    review: {
      tree: {
        label: "Review tree",
        description: "Left column of the Review view. \"Changed files\": only what the session changed, in its folders (like GitHub). \"All files\": the whole worktree, changed files in color (added in green, modified in orange, deleted in red).",
        options: {
          changed: "Changed files",
          all: "All files"
        }
      }
    },
    coordination: {
      linkedDirect: {
        label: "Direct messages between linked sessions",
        description: "An agent can list the other open sessions, from all workspaces, and write to them (\"peers\" and \"send_message\" tools). By default, each message waits for your approval. When enabled, a message between two sessions you have linked (\"Links\" button) is delivered right away, without approval: the link is the authorization. It stays in both sessions' history."
      }
    },
    checks: {
      runOnTurnEnd: {
        label: "Run checks at the end of each turn",
        description: "When a session of this workspace finishes a turn, its checks (tests, lint…) are run automatically in its worktree."
      },
      requireForMerge: {
        label: "Require green checks to merge",
        description: "A session's local merge is refused until all the workspace's checks have passed on its current code. An admin can override by giving a reason, which is logged."
      }
    },
    budget: {
      session: {
        cost: {
          label: "Cost budget per session",
          description: "Maximum cost of a session, in the currency the agent declares (0: no budget). Near the limit the session flags it; at the limit it receives no more instructions until an admin raises the budget (if the mode is \"stop\")."
        }
      },
      weekly: {
        cost: {
          label: "Cost budget per week",
          description: "Maximum cost of all the workspace's sessions over a week (from Monday 00:00 UTC), 0: no budget. Once reached, no session of the workspace receives instructions until the next week or a raise."
        }
      },
      warnAt: {
        label: "Alert threshold (%)",
        description: "Share of the budget from which a warning is given."
      },
      mode: {
        label: "When the budget is reached",
        description: "\"Warn\" records the event without blocking anything; \"Stop\" interrupts the current turn and refuses new instructions.",
        options: {
          stop: "Stop",
          warn: "Warn only"
        }
      }
    },
    agents: {
      confinement: {
        label: "Confine agents",
        description: "\"Files\": a session's agent can only write in the session's worktrees (and its own working folders), and cannot read your secrets (~/.ssh, ~/.aws, tokens…), Maalem's data or other sessions' worktrees. The network stays open. Applies the next time the agent starts. If the machine cannot confine (macOS: sandbox-exec; Linux: bubblewrap), the session refuses to start rather than run unprotected.",
        options: {
          off: "Disabled",
          files: "Files"
        }
      }
    },
    update: {
      autoCheck: {
        label: "Check for updates",
        description: "The desktop app looks for a new version on GitHub at startup, then every six hours."
      },
      prerelease: {
        label: "Pre-release versions",
        description: "Also offer versions marked \"pre-release\" on GitHub."
      }
    }
  },
};
