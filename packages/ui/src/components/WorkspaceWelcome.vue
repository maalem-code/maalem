<script setup lang="ts">
import { Boxes } from "@lucide/vue";
import { ref } from "vue";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useMaalem } from "@/stores/maalem";

const store = useMaalem();
const name = ref("");
function create() {
  if (name.value.trim()) store.createWorkspace(name.value.trim());
}
</script>

<template>
  <div class="grid h-full place-items-center p-6">
    <div class="flex w-full max-w-md flex-col gap-4">
      <Boxes class="size-8 text-muted-foreground" />
      <h2 class="text-xl font-semibold">Créez votre premier workspace</h2>
      <p class="text-sm text-muted-foreground">
        Un workspace regroupe les dépôts d'un même projet (par exemple le back et le front). Vous y ajoutez un ou plusieurs dépôts déjà commités, puis vous lancez des sessions : chacune travaille dans ses propres worktrees.
      </p>
      <form v-if="store.isAdmin" class="flex gap-2" @submit.prevent="create">
        <Input v-model="name" autofocus placeholder="Nom du workspace (ex. Mon produit)" />
        <Button type="submit" :disabled="!name.trim()">Créer</Button>
      </form>
      <p v-else class="text-sm">Aucun workspace n'existe encore : demandez à un administrateur d'en créer un.</p>
    </div>
  </div>
</template>
