/** French words for things the protocol package describes in data (rules, merge gate, pull request description). */
export const textFr = {
  protocolText: {
    tool: { "*": "tout", read: "lecture", edit: "modification", delete: "suppression", move: "déplacement", search: "recherche", execute: "commande", think: "réflexion", fetch: "réseau", other: "autre" },
    action: { allow: "Toujours autoriser", ask: "Toujours demander", deny: "Toujours refuser" },
    rule: "{action} · {tool}{where}",
    inWorktree: " dans le worktree",
    gate: {
      failing: "en échec : {names}",
      running: "en cours : {names}",
      stale: "périmées (un tour a eu lieu depuis) : {names}",
      missing: "jamais lancées : {names}",
    },
    pr: {
      heading: "Ce qui s'est passé",
      someone: "quelqu'un",
      session: "Session",
      initialRequest: "Demande initiale ({askers}) : « {quote} »",
      counts: "{prompts} message(s) humain(s), {turns} tour(s) de l'agent, {calls} appel(s) d'outil",
      approvals: "Approbations : {allowed} autorisée(s) et {refused} refusée(s) par un humain, {byRule} autorisée(s) et {refusedByRule} refusée(s) par une règle",
      review: "Revue : {count} commentaire(s) sur le diff",
      checks: "Vérifications :",
      stale: "périmée (un tour a eu lieu depuis)",
      override: "Fusion malgré des vérifications non vertes{by} : {reason}",
      overrideBy: " par {by}",
      generated: "Description générée par Maalem à partir du journal des sessions.",
      status: { passed: "réussie", failed: "en échec", timeout: "délai dépassé", error: "erreur", running: "en cours" },
    },
  },
};
