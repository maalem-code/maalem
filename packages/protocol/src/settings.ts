/**
 * Settings, VS Code style: a registry of typed settings, each set at up to three scopes.
 *
 *   default  <  application (the daemon, set by admins)  <  user (each person)  <  workspace (the project, set by admins)
 *
 * A setting only takes values from the scopes it declares (`scopes`): the zoom is personal, an update channel
 * belongs to the installation, and so on. Extensions add their own settings, prefixed with their id.
 */
import { DEFAULT_AGENT } from "./ids.js";

export type SettingScope = "application" | "user" | "workspace";
export const SETTING_SCOPES: SettingScope[] = ["application", "user", "workspace"];
export type SettingValue = boolean | number | string;
export type SettingValues = Record<string, SettingValue>;

interface Base {
  /** `<area>.<name>`; an extension's settings start with its id. */
  key: string;
  label: string;
  description: string;
  /** Groups settings in the page. */
  category: string;
  scopes: SettingScope[];
}
export type SettingDef = Base &
  (
    | { type: "boolean"; default: boolean }
    | { type: "number"; default: number; min: number; max: number; step?: number }
    | { type: "string"; default: string; maxLength?: number }
    | { type: "enum"; default: string; options: { value: string; label: string }[] }
  );

/** The settings of the core. Extensions declare theirs in their daemon half (`settings`). */
export const CORE_SETTINGS: SettingDef[] = [
  { key: "ui.zoom", label: "Zoom de l'interface", description: "Échelle de tout le texte et des espacements, en pourcentage.", category: "Apparence", scopes: ["user"], type: "number", default: 100, min: 70, max: 160, step: 5 },
  { key: "ui.codeFontFamily", label: "Police du code", description: "Police à chasse fixe du code et des diffs (par exemple « JetBrains Mono »). Vide : Geist Mono. Elle doit être installée sur votre machine.", category: "Apparence", scopes: ["user"], type: "string", default: "", maxLength: 100 },
  { key: "ui.language", label: "Langue de l'interface", description: "Langue des menus et des messages. Par défaut : anglais. « Automatique » suit celle du navigateur. Les textes qui ne sont pas encore traduits restent en français.", category: "Apparence", scopes: ["user"], type: "enum", default: "en", options: [{ value: "auto", label: "Automatique" }, { value: "fr", label: "Français" }, { value: "en", label: "English" }] },
  { key: "ui.notifications", label: "Notifications du bureau", description: "Afficher une notification quand une session attend votre approbation, tombe en erreur ou termine un tour, si vous n'êtes pas en train de la regarder. Le navigateur ou l'application demande l'autorisation la première fois.", category: "Apparence", scopes: ["user"], type: "boolean", default: false },
  { key: "sessions.resumeOnStart", label: "Reprendre les sessions au démarrage", description: "Au redémarrage du démon, relance l'agent des sessions de ce workspace qui étaient actives à l'arrêt (au plus 8, les plus récentes). Sinon elles restent suspendues jusqu'au prochain message.", category: "Sessions", scopes: ["workspace"], type: "boolean", default: true },
  { key: "sessions.defaultAgent", label: "Agent par défaut", description: "L'agent présélectionné quand on crée une session (identifiant fourni par une extension, par exemple claude-code).", category: "Sessions", scopes: ["application", "user", "workspace"], type: "string", default: DEFAULT_AGENT, maxLength: 60 },
  { key: "sessions.defaultMode", label: "Mode de permission par défaut", description: "Le mode dans lequel démarre une session. Il ne change pas une session dont le mode a déjà été choisi. Les modes qui agissent sans demander engagent tous les membres : seul un admin règle ceci.", category: "Sessions", scopes: ["application", "workspace"], type: "enum", default: "default", options: [{ value: "default", label: "Manuel (demander)" }, { value: "acceptEdits", label: "Accepter les modifications" }, { value: "plan", label: "Plan" }, { value: "auto", label: "Auto" }, { value: "bypassPermissions", label: "Tout autoriser" }] },
  { key: "preview.tabs", label: "Onglets de l'Aperçu", description: "Les onglets de l'Aperçu affichés pour ce workspace, séparés par des virgules (services, web, api, ext:<extension>:<onglet>). Vide : tous. Se règle plus simplement depuis la page du workspace.", category: "Aperçu", scopes: ["workspace"], type: "string", default: "", maxLength: 400 },
  { key: "review.tree", label: "Arborescence de la revue", description: "Colonne de gauche de la vue Review. « Fichiers modifiés » : seulement ce que la session a changé, dans ses dossiers (comme GitHub). « Tous les fichiers » : tout le worktree, les fichiers modifiés en couleur (ajouté en vert, modifié en orange, supprimé en rouge).", category: "Revue", scopes: ["user"], type: "enum", default: "changed", options: [{ value: "changed", label: "Fichiers modifiés" }, { value: "all", label: "Tous les fichiers" }] },
  { key: "coordination.linkedDirect", label: "Messages directs entre sessions liées", description: "Un agent peut lister les autres sessions ouvertes, de tous les workspaces, et leur écrire (outils « peers » et « send_message »). Par défaut, chaque message attend votre accord. Activé, un message entre deux sessions que vous avez reliées (bouton « Liens ») est remis tout de suite, sans validation : le lien vaut autorisation. Il reste dans l'historique des deux sessions.", category: "Coordination", scopes: ["application", "workspace"], type: "boolean", default: false },
  { key: "checks.runOnTurnEnd", label: "Lancer les vérifications à la fin de chaque tour", description: "Quand une session de ce workspace termine un tour, ses vérifications (tests, lint…) sont lancées automatiquement dans son worktree.", category: "Vérifications", scopes: ["application", "workspace"], type: "boolean", default: false },
  { key: "checks.requireForMerge", label: "Exiger des vérifications au vert pour fusionner", description: "La fusion locale d'une session est refusée tant que toutes les vérifications du workspace n'ont pas réussi sur son code actuel. Un admin peut passer outre en donnant une raison, qui est journalisée.", category: "Vérifications", scopes: ["application", "workspace"], type: "boolean", default: false },
  { key: "budget.session.cost", label: "Budget de coût par session", description: "Coût maximal d'une session, dans la devise que l'agent déclare (0 : aucun budget). À l'approche de la limite la session le signale ; à la limite elle ne reçoit plus de consigne tant qu'un admin ne relève pas le budget (si le mode est « arrêter »).", category: "Budgets", scopes: ["application", "workspace"], type: "number", default: 0, min: 0, max: 100000, step: 0.5 },
  { key: "budget.weekly.cost", label: "Budget de coût par semaine", description: "Coût maximal de toutes les sessions du workspace sur une semaine (du lundi 00:00 UTC), 0 : aucun budget. Atteint, plus aucune session du workspace ne reçoit de consigne avant la semaine suivante ou un relèvement.", category: "Budgets", scopes: ["application", "workspace"], type: "number", default: 0, min: 0, max: 1000000, step: 1 },
  { key: "budget.warnAt", label: "Seuil d'alerte (%)", description: "Part du budget à partir de laquelle on prévient.", category: "Budgets", scopes: ["application", "workspace"], type: "number", default: 80, min: 1, max: 99, step: 1 },
  { key: "budget.mode", label: "Au budget atteint", description: "« Prévenir » note l'événement sans rien bloquer ; « Arrêter » interrompt le tour en cours et refuse les nouvelles consignes.", category: "Budgets", scopes: ["application", "workspace"], type: "enum", default: "stop", options: [{ value: "stop", label: "Arrêter" }, { value: "warn", label: "Prévenir seulement" }] },
  { key: "agents.confinement", label: "Confiner les agents", description: "« Fichiers » : l'agent d'une session ne peut écrire que dans les worktrees de la session (et ses propres dossiers de travail), ni lire vos secrets (~/.ssh, ~/.aws, jetons…), les données de Maalem ou les worktrees des autres sessions. Le réseau reste ouvert. S'applique au prochain démarrage de l'agent. Si la machine ne sait pas confiner (macOS : sandbox-exec ; Linux : bubblewrap), la session refuse de démarrer plutôt que de tourner sans protection.", category: "Sécurité", scopes: ["application", "workspace"], type: "enum", default: "off", options: [{ value: "off", label: "Désactivé" }, { value: "files", label: "Fichiers" }] },
  { key: "update.autoCheck", label: "Rechercher les mises à jour", description: "L'application de bureau cherche une nouvelle version sur GitHub au démarrage, puis toutes les six heures.", category: "Mises à jour", scopes: ["application"], type: "boolean", default: true },
  { key: "update.prerelease", label: "Versions préliminaires", description: "Proposer aussi les versions marquées « pre-release » sur GitHub.", category: "Mises à jour", scopes: ["application"], type: "boolean", default: false },
];

/** Throws a readable error when `value` is not acceptable for `def`; returns the value to store. */
export function validateSetting(def: SettingDef, value: unknown): SettingValue {
  switch (def.type) {
    case "boolean":
      if (typeof value !== "boolean") throw new Error(`${def.key}: true or false expected`);
      return value;
    case "number":
      if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`${def.key}: a number is expected`);
      if (value < def.min || value > def.max) throw new Error(`${def.key}: between ${def.min} and ${def.max}`);
      return value;
    case "string":
      if (typeof value !== "string") throw new Error(`${def.key}: text is expected`);
      if (value.length > (def.maxLength ?? 500)) throw new Error(`${def.key}: ${def.maxLength ?? 500} characters at most`);
      if (/[\u0000-\u001f]/.test(value)) throw new Error(`${def.key}: control characters are not allowed`);
      return value;
    case "enum":
      if (typeof value !== "string" || !def.options.some((o) => o.value === value)) throw new Error(`${def.key}: unknown value`);
      return value;
  }
}

/** Highest to lowest: the order `resolveSetting` follows. */
export const SETTING_PRECEDENCE = ["workspace", "user", "application"] as const;

export interface SettingLayers {
  application?: SettingValues;
  user?: SettingValues;
  workspace?: SettingValues;
}

/** The value in force, and the scope it comes from (`default` when nobody set it). */
export function resolveSetting(def: SettingDef, layers: SettingLayers): { value: SettingValue; from: SettingScope | "default" } {
  for (const scope of SETTING_PRECEDENCE) {
    if (!def.scopes.includes(scope)) continue;
    const v = layers[scope]?.[def.key];
    if (v !== undefined) return { value: v, from: scope };
  }
  return { value: def.default, from: "default" };
}

/** What a settings tab shows for a setting: the tab's own value, else what the scopes below it give (the tab's own scope and the ones under it count, never the ones above). */
export function settingShownIn(def: SettingDef, tab: SettingScope, layers: SettingLayers): SettingValue {
  const from = SETTING_PRECEDENCE.indexOf(tab);
  const below: SettingLayers = {};
  for (const scope of SETTING_PRECEDENCE.slice(from)) below[scope] = layers[scope];
  return resolveSetting(def, below).value;
}
