# Maalem

> **Maalem** is an open-source IDE for teams where you *supervise coding agents instead of coding*: one git worktree per session, live diff review, multi-repo workspaces, approvals, and coordination between sessions, built on the [Agent Client Protocol](https://agentclientprotocol.com) (ACP). It runs as a Bun daemon (SQLite) with a Vue web UI and an optional Electron shell.
> Status: early, pre-1.0. The documentation below is in French; see [CONTRIBUTING.md](CONTRIBUTING.md), [SECURITY.md](SECURITY.md) and the [MIT license](LICENSE).

Superviser des agents de code (ACP) au lieu de coder : une session = un worktree git, relecture des diffs, coordination entre sessions, livraison par tâche.
Détails d'architecture, sécurité et limites : [SPIKE.md](SPIKE.md).

## Essayer en local

Prérequis : [Bun](https://bun.sh), git, et un Claude Code déjà connecté sur cette machine (l'adaptateur ACP réutilise votre connexion). Optionnels : `docker` (onglet Aperçu), `gh` (pull requests).

```bash
bun install
bun run start
```

Au **premier lancement**, le terminal affiche un lien de connexion (`http://127.0.0.1:4317/#token=…`) : ouvrez-le une fois, vous êtes administrateur. Plus tard :

```bash
bun run login-link        # réaffiche le lien tant que le jeton d'origine n'a pas été renouvelé
```

Premiers pas dans l'interface :
1. **Créez un workspace** (écran d'accueil) : il regroupe les dépôts d'un même projet, par exemple le back et le front.
2. **Ajoutez-y un ou plusieurs dépôts** déjà commités : « Choisir un dossier… » parcourt les dossiers de la machine du daemon (les dépôts git sont repérés), ou saisissez un chemin.
3. **Créez une session** (formulaire en bas de la barre latérale : cases des dépôts du workspace + consigne) : l'agent travaille dans son propre worktree par dépôt.
4. Onglets de la session : **Transcript**, **Review (diff)** (commentaires de revue, « Envoyer la revue à l'agent »), **Code** (explorateur), **Aperçu** (serveurs, Docker, web, client API).
5. **Tâches** (propres au workspace) : regrouper plusieurs sessions/dépôts, valider leurs messages et le contrat partagé, puis **Livraison** (commit, push, PR, fusion).
6. **Équipe** : inviter quelqu'un (il reçoit un jeton). Seuls les administrateurs créent des workspaces et y ajoutent des dépôts.

Le sélecteur en haut de la barre latérale change de workspace ; « Dépôts du workspace » permet de les parcourir en lecture seule, d'en ajouter ou d'en retirer.

Données : `~/.maalem/` (SQLite, token du propriétaire, worktrees des sessions multi-dépôts). Autre dossier : `MAALEM_DATA=/chemin bun run start`. Autre port : `PORT=4400`.
Pour un essai jetable : `MAALEM_DATA=$(mktemp -d) bun run start`.

## Version bureau (Electron)

```bash
bun run desktop                              # fenêtre sur le daemon local (démarré ou réutilisé), déjà connecté
MAALEM_URL=https://hote:4317 bun run desktop # fenêtre sur un daemon distant (connexion avec votre jeton)
MAALEM_DEBUG_PORT=9333 bun run desktop       # débogage Chromium sur 127.0.0.1:9333 (DevTools, scripts)
```

La fenêtre est une simple coque : aucune API Node dans la page, pas de preload, navigation limitée à l'origine du daemon (les liens s'ouvrent dans le navigateur système). Le jeton du propriétaire devient un cookie HttpOnly, il n'apparaît dans aucune URL.
Menu View → Toggle Developer Tools pour déboguer l'interface. Le daemon n'est arrêté à la fermeture que s'il a été démarré par la fenêtre.

## Vérifier

```bash
bun run typecheck
(cd packages/daemon && bun test)
(cd packages/ui && bunx vitest run)
bun run e2e:auth && bun run e2e:preview     # sans agent
bun run e2e:review /chemin/d/un/depot       # avec de vrais agents (les autres e2e:* aussi)
```

Attention : un agent n'est pas confiné à son worktree et hérite de votre configuration Claude (connecteurs, Bash autorisé). Voir SPIKE.md, section « Accounts ».

## Contribuer et licence

Voir [CONTRIBUTING.md](CONTRIBUTING.md), [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) et [SECURITY.md](SECURITY.md). Licence [MIT](LICENSE).
