/** French messages of the "misc" area: Preview panels (services, web, API) and Settings. Top-level keys are namespaces owned by this file only (see docs/I18N.md).
 *  `settingDefs.<setting key>` mirrors CORE_SETTINGS (packages/protocol/src/settings.ts): a unit test keeps the two equal. */
export const miscFr = {
  preview: {
    all: "Tous les panneaux (+{n})",
    useful: "Panneaux utiles seulement",
    agentShows: "L'agent a ouvert le panneau {panel}",
    open: "Ouvrir",
    noteShown: "L'agent a ouvert l'aperçu {panel} {url}",
    noteHidden: "L'agent a masqué l'aperçu {panel}",
  },
  services: {
    sessionServers: "Serveurs lancés par cette session",
    rescan: "Relire",
    sessionServersHint: "Processus à l'écoute dont le dossier de travail est dans les worktrees de la session. Mis à jour toutes les 5 secondes.",
    scanning: "Analyse…",
    nothingListening: "Rien n'écoute pour l'instant. Demandez à l'agent de lancer l'application (ou un serveur de dev).",
    webPreview: "Aperçu web",
    apiClient: "Client API",
    web: "Web",
    api: "API",
    showOtherPorts: "Voir les autres ports locaux ({count})",
    hideOtherPorts: "Masquer les autres ports locaux ({count})",
    docker: "Conteneurs Docker",
    dockerUnavailable: "Docker indisponible : {reason}.",
    dockerHint: "Rattachés à la session : projet compose ou bind mount dans ses worktrees. Seuls ceux-là peuvent être relus (logs) ou pilotés d'ici.",
    noContainers: "Aucun conteneur lancé depuis cette session.",
    logs: "Logs",
    start: "Démarrer",
    stop: "Arrêter",
    restart: "Redémarrer",
    showOtherContainers: "Voir les autres conteneurs de la machine ({count}, lecture seule)",
    hideOtherContainers: "Masquer les autres conteneurs de la machine ({count}, lecture seule)"
  },
  apiClient: {
    sourcePlaceholder: "openapi.yaml ou http://127.0.0.1:3000/openapi.json",
    loadSpec: "Charger la spécification",
    specHint: "Fichier du worktree (JSON ou YAML, OpenAPI 3 ou Swagger 2), ou URL locale. Sans spécification, saisissez une requête à la main.",
    filterPlaceholder: "Filtrer les opérations…",
    otherTag: "Autres",
    history: "Historique",
    noRequests: "Aucune requête envoyée.",
    server: "Serveur",
    send: "Envoyer",
    missingPathParams: "Paramètre(s) de chemin à renseigner : {names}",
    headerPlaceholder: "En-tête",
    headerValuePlaceholder: "valeur (ex. Bearer …)",
    addHeader: "En-tête",
    bodyPlaceholder: "Corps de la requête (JSON…)",
    localOnly: "Les requêtes partent du daemon et n'atteignent que cette machine (localhost, 127.x.x.x). Les redirections ne sont pas suivies. Les en-têtes d'authentification ne sont pas conservés dans l'historique.",
    responseHere: "La réponse s'affichera ici.",
    showHeaders: "Voir les en-têtes ({count})",
    hideHeaders: "Masquer les en-têtes ({count})",
    binary: "Réponse binaire, non affichée.",
    truncated: "Réponse tronquée à 2 Mo.",
    emptyBody: "(corps vide)",
    bytes: "{n} o",
    kilobytes: "{n} Ko"
  },
  webPreview: {
    proxied: "Servi depuis la machine du démon, à travers votre connexion.",
    invalidAddress: "Adresse invalide.",
    localOnly: "Seules les adresses locales (localhost, 127.x.x.x) sont affichées ici.",
    selfOrigin: "C'est l'adresse de Maalem lui-même : choisissez le serveur de l'application.",
    reload: "Recharger",
    openInTab: "Ouvrir dans un onglet",
    pickServer: "Choisissez un serveur dans l'onglet Services, ou saisissez une adresse locale.",
    frameTitle: "Aperçu de l'application",
    footer: "L'aperçu charge le serveur depuis votre navigateur : à distance, redirigez le port (ex. {code}). Si la page refuse d'être encadrée, utilisez « Ouvrir dans un onglet »."
  },
  settingsView: {
    title: "Paramètres",
    intro: "Par défaut, puis l'application, puis vous, puis le workspace : la valeur la plus proche du travail l'emporte.",
    tabs: {
      user: {
        label: "Utilisateur",
        hint: "Vos préférences, sur tous les workspaces et tous vos appareils."
      },
      workspace: {
        label: "Workspace",
        hint: "Propres au workspace ouvert : elles l'emportent sur les vôtres. Réservé aux admins."
      },
      application: {
        label: "Application",
        hint: "Pour toute l'installation (le daemon) : valeurs par défaut de tous. Réservé aux admins."
      }
    },
    search: "Rechercher un paramètre",
    openWorkspace: "Ouvrez un workspace pour régler ses paramètres.",
    adminOnly: "Seuls les administrateurs modifient ces paramètres. Vous les voyez tels qu'ils sont.",
    noneMatch: "Aucun paramètre ne correspond.",
    noneAtLevel: "Aucun paramètre à ce niveau.",
    modifiedHere: "Modifié à ce niveau",
    resetTitle: "Revenir à la valeur héritée",
    reset: "réinitialiser",
    overridden: "Remplacé par le workspace « {name} ».",
    yes: "Oui",
    no: "Non"
  },
  settingCategories: {
    appearance: "Apparence",
    sessions: "Sessions",
    review: "Revue",
    coordination: "Coordination",
    checks: "Vérifications",
    budgets: "Budgets",
    security: "Sécurité",
    updates: "Mises à jour",
    preview: "Aperçu"
  },
  settingDefs: {
    preview: { tabs: { label: "Onglets de l'Aperçu", description: "Les onglets de l'Aperçu affichés pour ce workspace, séparés par des virgules (services, web, api, ext:<extension>:<onglet>). Vide : tous. Se règle plus simplement depuis la page du workspace." } },
    git: { pollSeconds: { label: "Rafraîchissement du graphe Git", description: "Intervalle, en secondes, entre deux relectures de l'historique quand l'onglet Git est visible." } },
    github: { pollSeconds: { label: "Rafraîchissement de GitHub", description: "Intervalle, en secondes, entre deux lectures de la liste et de la demande ouverte quand l'onglet est visible (attention aux limites de débit de l'API)." } },
    gitlab: { pollSeconds: { label: "Rafraîchissement de GitLab", description: "Intervalle, en secondes, entre deux lectures de la liste et de la demande ouverte quand l'onglet est visible (attention aux limites de débit de l'API)." } },
    ui: {
      zoom: {
        label: "Zoom de l'interface",
        description: "Échelle de tout le texte et des espacements, en pourcentage."
      },
      codeFontFamily: {
        label: "Police du code",
        description: "Police à chasse fixe du code et des diffs (par exemple « JetBrains Mono »). Vide : Geist Mono. Elle doit être installée sur votre machine."
      },
      language: {
        label: "Langue de l'interface",
        description: "Langue des menus et des messages. Par défaut : anglais. « Automatique » suit celle du navigateur. Les textes qui ne sont pas encore traduits restent en français.",
        options: {
          auto: "Automatique",
          fr: "Français",
          en: "English"
        }
      },
      notifications: {
        label: "Notifications du bureau",
        description: "Afficher une notification quand une session attend votre approbation, tombe en erreur ou termine un tour, si vous n'êtes pas en train de la regarder. Le navigateur ou l'application demande l'autorisation la première fois."
      }
    },
    sessions: {
      defaultMode: {
        label: "Mode de permission par défaut",
        description: "Le mode dans lequel démarre une session. Il ne change pas une session dont le mode a déjà été choisi. Les modes qui agissent sans demander engagent tous les membres : seul un admin règle ceci.",
        options: {
          default: "Manuel (demander)",
          acceptEdits: "Accepter les modifications",
          plan: "Plan",
          auto: "Auto",
          bypassPermissions: "Tout autoriser"
        }
      },
      resumeOnStart: {
        label: "Reprendre les sessions au démarrage",
        description: "Au redémarrage du démon, relance l'agent des sessions de ce workspace qui étaient actives à l'arrêt (au plus 8, les plus récentes). Sinon elles restent suspendues jusqu'au prochain message."
      },
      defaultAgent: {
        label: "Agent par défaut",
        description: "L'agent présélectionné quand on crée une session (identifiant fourni par une extension, par exemple claude-code)."
      }
    },
    review: {
      tree: {
        label: "Arborescence de la revue",
        description: "Colonne de gauche de la vue Review. « Fichiers modifiés » : seulement ce que la session a changé, dans ses dossiers (comme GitHub). « Tous les fichiers » : tout le worktree, les fichiers modifiés en couleur (ajouté en vert, modifié en orange, supprimé en rouge).",
        options: {
          changed: "Fichiers modifiés",
          all: "Tous les fichiers"
        }
      }
    },
    coordination: {
      linkedDirect: {
        label: "Messages directs entre sessions liées",
        description: "Un agent peut lister les autres sessions ouvertes, de tous les workspaces, et leur écrire (outils « peers » et « send_message »). Par défaut, chaque message attend votre accord. Activé, un message entre deux sessions que vous avez reliées (bouton « Liens ») est remis tout de suite, sans validation : le lien vaut autorisation. Il reste dans l'historique des deux sessions."
      }
    },
    checks: {
      runOnTurnEnd: {
        label: "Lancer les vérifications à la fin de chaque tour",
        description: "Quand une session de ce workspace termine un tour, ses vérifications (tests, lint…) sont lancées automatiquement dans son worktree."
      },
      requireForMerge: {
        label: "Exiger des vérifications au vert pour fusionner",
        description: "La fusion locale d'une session est refusée tant que toutes les vérifications du workspace n'ont pas réussi sur son code actuel. Un admin peut passer outre en donnant une raison, qui est journalisée."
      }
    },
    budget: {
      session: {
        cost: {
          label: "Budget de coût par session",
          description: "Coût maximal d'une session, dans la devise que l'agent déclare (0 : aucun budget). À l'approche de la limite la session le signale ; à la limite elle ne reçoit plus de consigne tant qu'un admin ne relève pas le budget (si le mode est « arrêter »)."
        }
      },
      weekly: {
        cost: {
          label: "Budget de coût par semaine",
          description: "Coût maximal de toutes les sessions du workspace sur une semaine (du lundi 00:00 UTC), 0 : aucun budget. Atteint, plus aucune session du workspace ne reçoit de consigne avant la semaine suivante ou un relèvement."
        }
      },
      warnAt: {
        label: "Seuil d'alerte (%)",
        description: "Part du budget à partir de laquelle on prévient."
      },
      mode: {
        label: "Au budget atteint",
        description: "« Prévenir » note l'événement sans rien bloquer ; « Arrêter » interrompt le tour en cours et refuse les nouvelles consignes.",
        options: {
          stop: "Arrêter",
          warn: "Prévenir seulement"
        }
      }
    },
    agents: {
      confinement: {
        label: "Confiner les agents",
        description: "« Fichiers » : l'agent d'une session ne peut écrire que dans les worktrees de la session (et ses propres dossiers de travail), ni lire vos secrets (~/.ssh, ~/.aws, jetons…), les données de Maalem ou les worktrees des autres sessions. Le réseau reste ouvert. S'applique au prochain démarrage de l'agent. Si la machine ne sait pas confiner (macOS : sandbox-exec ; Linux : bubblewrap), la session refuse de démarrer plutôt que de tourner sans protection.",
        options: {
          off: "Désactivé",
          files: "Fichiers"
        }
      }
    },
    update: {
      autoCheck: {
        label: "Rechercher les mises à jour",
        description: "L'application de bureau cherche une nouvelle version sur GitHub au démarrage, puis toutes les six heures."
      },
      prerelease: {
        label: "Versions préliminaires",
        description: "Proposer aussi les versions marquées « pre-release » sur GitHub."
      }
    }
  },
};
