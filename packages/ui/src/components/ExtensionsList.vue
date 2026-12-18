<script setup lang="ts">
import { Puzzle } from "@lucide/vue";
import { Badge } from "@/components/ui/badge";
import AgentIcon from "./AgentIcon.vue";
import { useMaalem } from "@/stores/maalem";

/** What the daemon loaded: built-in and external extensions, and the agents they provide. */
const store = useMaalem();
const agentsOf = (id: string) => store.agents.filter((a) => a.extension === id);
</script>

<template>
  <section class="flex flex-col gap-2">
    <h2 class="flex items-center gap-2 text-sm font-medium"><Puzzle class="size-4" /> Extensions</h2>
    <p class="text-xs text-muted-foreground">Activées par le daemon. Pour en désactiver ou en ajouter : fichier <code>config.json</code> du dossier de données (voir docs/EXTENSIONS.md), puis redémarrer le daemon.</p>
    <ul class="flex flex-col gap-2">
      <li v-for="e in store.extensions" :key="e.id" class="rounded-lg border px-3 py-2 text-sm">
        <div class="flex flex-wrap items-center gap-2">
          <span class="font-medium">{{ e.name }}</span>
          <span class="text-xs text-muted-foreground">{{ e.id }} · {{ e.version }}</span>
          <Badge variant="outline" class="text-[10px]">{{ e.builtin ? "intégrée" : "externe" }}</Badge>
          <Badge v-if="e.error" variant="destructive" class="text-[10px]">erreur</Badge>
        </div>
        <p v-if="e.description" class="text-xs text-muted-foreground">{{ e.description }}</p>
        <p v-if="e.error" class="text-xs text-red-400">{{ e.error }}</p>
        <p v-if="agentsOf(e.id).length" class="text-xs text-muted-foreground">
          Agents :
          <span v-for="a in agentsOf(e.id)" :key="a.id" class="mr-2 inline-flex items-center gap-1"><AgentIcon :agent="a.id" />{{ a.label }}{{ a.available ? "" : ` (indisponible : ${a.reason})` }}</span>
        </p>
      </li>
    </ul>
  </section>
</template>
