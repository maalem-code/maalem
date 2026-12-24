<p align="center"><img src="assets/logo/maalem.svg" alt="Maalem" width="96" height="96"></p>

# Maalem

[English](README.md) · **Français**

Superviser des agents de code (ACP) au lieu de coder : une session = un worktree git, relecture des diffs, coordination entre sessions, livraison par tâche.
Détails d'architecture, sécurité et limites : [SPIKE.md](SPIKE.md). Les agents (Claude Code, toute CLI ACP) et l'émulateur Android sont des extensions : voir [docs/EXTENSIONS.md](docs/EXTENSIONS.md) (en anglais). Retrouver vos sessions depuis un téléphone via un service que vous hébergez (connexion GitHub, MongoDB, STUN) : [docs/RELAY.md](docs/RELAY.md) (en anglais).

## Essayer en local

Prérequis : [Bun](https://bun.sh), git, et un Claude Code déjà connecté sur cette machine (l'adaptateur ACP réutilise votre connexion). Optionnels : `docker` (onglet Aperçu), le SDK Android (`ANDROID_HOME` ou emplacement par défaut ; Aperçu → Android), `gh` (pull requests).

```bash
bun install
bun run start
```

Au **premier lancement**, le terminal affiche un lien de connexion (`http://127.0.0.1:4317/#token=…`) : ouvrez-le une fois, vous êtes administrateur. Plus tard :

```bash
bun run login-link        # réaffiche le lien tant que le jeton d'origine n'a pas été renouvelé
```

Premiers pas dans l'interface :
Au premier lancement, un administrateur est guidé par un **assistant de démarrage** : choisir un agent et le tester (installé, démarre, parle ACP, ouvre une session, répond éventuellement à un court message), créer un workspace, puis ajouter un dépôt, soit un dossier local, soit une URL distante que Maalem clone pour vous (`https`, ou `ssh` avec les clés de l'utilisateur du daemon ; il ne demande jamais de mot de passe). La page **Premiers pas** (le `?` en bas de la barre d'activité) garde la liste d'étapes et les idées clés à portée de main. Les mêmes étapes à la main :

1. **Créez un workspace** (écran d'accueil) : il regroupe les dépôts d'un même projet, par exemple le back et le front.
2. **Ajoutez-y un ou plusieurs dépôts** déjà commités : « Choisir un dossier… » parcourt les dossiers de la machine du daemon (les dépôts git sont repérés), ou saisissez un chemin.
3. **Créez une session** (« Nouvelle » sur la ligne Sessions du panneau latéral : cases des dépôts du workspace + consigne) : l'agent travaille dans son propre worktree par dépôt.
4. Vues de la session (onglets, que l'on peut fractionner côte à côte ou l'un sous l'autre) : **Transcript**, **Review (diff)** (commentaires de revue, « Envoyer la revue à l'agent »), **Aperçu** (serveurs, Docker, web, client API, émulateur Android). La **barre d'activité** étroite tout à gauche change le panneau latéral (le workspace avec ses dépôts, ses sessions et ses fichiers, ou les tâches), donne les vues de la session ouverte, ses outils sous « … », et porte les icônes des extensions (graphe Git avec diffs et blame, pull requests GitHub, merge requests GitLab) ; glisser pour réordonner, clic droit pour masquer, `Ctrl/⌘ 1…9` pour sauter. Les fichiers s'ouvrent en onglets depuis les arborescences du panneau latéral ; un fichier modifié s'ouvre sur ses changements. `Ctrl/⌘ B` masque le panneau latéral et le fait revenir.
**Récupérer vos sessions** (proposé par l'assistant de démarrage ; ensuite, l'icône d'horloge en bas de la barre d'activité ; administrateurs) : les conversations que votre agent a gardées sur cette machine, par projet. Maalem garde une copie de celles que vous choisissez, qui reste quand l'agent efface les siennes, et ne démarre rien. Une session récupérée est dans le panneau latéral, à lire ; **Reprendre ici** la continue dans un worktree neuf, sur sa branche, avec ses fichiers non commités si vous le voulez. L'original n'est jamais touché, et *Remettre* la rend à l'agent. Tout agent dont l'extension lit l'historique peut participer ; Claude Code est le seul pour l'instant. Les sessions lancées dans le cloud de claude.ai ne sont pas stockées sur la machine et n'apparaissent pas.

5. **Tâches** (propres au workspace) : regrouper plusieurs sessions/dépôts, valider leurs messages et le contrat partagé, puis **Livraison** (commit, push, PR, fusion).
6. **Comptes** : seuls les administrateurs créent des workspaces et y ajoutent des dépôts. La page pour inviter quelqu'un est retirée pour l'instant ; le daemon garde les comptes.

Le workspace appartient à la fenêtre, comme dans VS Code : son nom, en haut du panneau latéral, est un menu qui permet d'en changer, de l'ouvrir dans une nouvelle fenêtre et de gérer ses dépôts. En dessous, la ligne Dépôts affiche chaque dépôt avec son arborescence (lecture seule).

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

Les installateurs (macOS, signé et notarisé ; Linux ; Windows, non signé) sont produits par le workflow *Release* quand on pousse un tag `v*` : voir [docs/RELEASING.md](docs/RELEASING.md) (en anglais). L'application cherche les nouvelles versions sur GitHub.

Les paramètres (utilisateur, workspace, application) sont derrière la roue crantée en bas de la barre de gauche, ou `Ctrl/⌘ ,`.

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

Maalem est un projet indépendant, non affilié à Anthropic, ni parrainé ou approuvé par elle ; « Claude » et son symbole sont des marques d'Anthropic (voir `packages/ui/public/agents/README.md`).
