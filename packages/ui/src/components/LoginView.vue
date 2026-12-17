<script setup lang="ts">
import { KeyRound } from "@lucide/vue";
import { ref } from "vue";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useMaalem } from "@/stores/maalem";

const store = useMaalem();
const token = ref("");
const busy = ref(false);
async function submit() {
  if (!token.value.trim()) return;
  busy.value = true;
  await store.login(token.value.trim());
  busy.value = false;
}
</script>

<template>
  <div class="grid h-full place-items-center p-6">
    <form class="flex w-full max-w-sm flex-col gap-3 rounded-lg border bg-card p-6" @submit.prevent="submit">
      <div class="flex items-center gap-2"><KeyRound class="size-5" /><h1 class="text-lg font-semibold tracking-tight">Maalem</h1></div>
      <p class="text-sm text-muted-foreground">
        Collez votre jeton personnel. Au premier lancement, le daemon affiche un lien de connexion et range le jeton de l'administrateur dans <code>owner.token</code> (dossier de données, lisible par vous seul).
        Les autres membres reçoivent leur jeton d'un administrateur.
      </p>
      <Input v-model="token" type="password" autocomplete="off" placeholder="mlm_…" class="font-mono text-xs" autofocus />
      <p v-if="store.loginError" class="text-sm text-red-400">{{ store.loginError }}</p>
      <Button type="submit" :disabled="busy || !token.trim()">Se connecter</Button>
    </form>
  </div>
</template>
