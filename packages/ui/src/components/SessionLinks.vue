<script setup lang="ts">
import type { LinkKind } from "@maalem/protocol";
import { LINK_KINDS } from "@maalem/protocol";
import { ArrowRightLeft, Link2, X } from "@lucide/vue";
import { computed, ref, watch } from "vue";
import { Button } from "@/components/ui/button";
import { LINK_LABEL, LINK_LABEL_REVERSE, linksOpen } from "@/lib/history";
import { useMaalem } from "@/stores/maalem";

/** Links of the selected session: what it continues, depends on or is related to, in Maalem or among the sessions Claude kept. */
const store = useMaalem();
const sid = computed(() => store.selected?.id ?? "");
const mine = computed(() => store.linksOf(sid.value));
const others = computed(() => store.wsSessions.filter((s) => s.id !== sid.value && !s.reviewOf));
const to = ref("");
const kind = ref<LinkKind>("related");
const KIND_NAME: Record<LinkKind, string> = { related: "Liée à", continues: "Poursuit", "depends-on": "Dépend de" };
watch(sid, () => (to.value = others.value[0]?.id ?? ""), { immediate: true });
const claudeTitle = (id: string) => store.externalSessions["claude-code"]?.sessions.find((s) => s.id === id)?.title ?? `session Claude ${id.slice(0, 8)}`;

function view(l: (typeof mine.value)[number]) {
  const self = l.from.kind === "maalem" && l.from.id === sid.value;
  const other = self ? l.to : l.from;
  return { other, label: self ? LINK_LABEL[l.kind] : LINK_LABEL_REVERSE[l.kind], name: other.kind === "maalem" ? store.sessionLabel(other.id) : claudeTitle(other.id) };
}
function add() {
  if (!to.value) return;
  store.addLink({ kind: "maalem", id: sid.value }, { kind: "maalem", id: to.value }, kind.value);
}
</script>

<template>
  <section v-if="linksOpen && store.selected" class="shrink-0 border-b bg-muted/20 px-3 py-2 text-xs" aria-label="Liens de la session">
    <div class="flex items-center gap-2">
      <Link2 class="size-3.5 text-muted-foreground" />
      <span class="font-medium">Liens</span>
      <span class="flex-1" />
      <button type="button" class="text-muted-foreground hover:underline" @click="store.view = { kind: 'history' }">Sessions Claude de cette machine…</button>
      <button type="button" class="grid size-5 place-items-center rounded hover:bg-accent" title="Fermer" aria-label="Fermer les liens" @click="linksOpen = false"><X class="size-3.5" /></button>
    </div>
    <p v-if="!mine.length" class="mt-1 text-muted-foreground">Aucun lien. Reliez cette session à une autre qu'elle poursuit, dont elle dépend, ou qui traite du même sujet.</p>
    <ul v-else class="mt-1 flex flex-col gap-1">
      <li v-for="l in mine" :key="l.id" class="flex flex-wrap items-center gap-2">
        <span class="text-muted-foreground">{{ view(l).label }}</span>
        <button v-if="view(l).other.kind === 'maalem'" type="button" class="min-w-0 truncate font-medium hover:underline" @click="store.select(view(l).other.id)">{{ view(l).name }}</button>
        <span v-else class="min-w-0 truncate font-medium" title="Session Claude hors Maalem">{{ view(l).name }}</span>
        <Button size="sm" variant="outline" class="ml-auto h-6 px-2" title="Envoie à cette session un résumé de l'autre (titre, première demande, derniers échanges) comme contexte" @click="store.linkContext(l.id, sid)"><ArrowRightLeft class="size-3" /> Donner le contexte</Button>
        <button type="button" class="grid size-5 place-items-center rounded text-muted-foreground hover:bg-accent" title="Retirer le lien" aria-label="Retirer le lien" @click="store.deleteLink(l.id)"><X class="size-3" /></button>
      </li>
    </ul>
    <p class="mt-1 text-muted-foreground">L'agent de cette session peut lister toutes les sessions ouvertes, de tous les workspaces, et leur écrire (outils « peers » et « send_message ») : chaque message attend votre accord, sauf entre sessions liées si le réglage « Messages directs entre sessions liées » du workspace est activé.</p>
    <form v-if="others.length" class="mt-2 flex flex-wrap items-center gap-2" @submit.prevent="add">
      <select v-model="kind" class="h-7 rounded-md border bg-background px-1.5" aria-label="Nature du lien"><option v-for="k in LINK_KINDS" :key="k" :value="k">{{ KIND_NAME[k] }}</option></select>
      <select v-model="to" class="h-7 min-w-0 flex-1 rounded-md border bg-background px-1.5" aria-label="Autre session"><option v-for="s in others" :key="s.id" :value="s.id">{{ store.sessionLabel(s.id) }}</option></select>
      <Button type="submit" size="sm" variant="outline" class="h-7">Relier</Button>
    </form>
  </section>
</template>
