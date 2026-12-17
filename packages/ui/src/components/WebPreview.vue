<script setup lang="ts">
import { ExternalLink, RefreshCw } from "@lucide/vue";
import { computed, ref, watch } from "vue";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const props = defineProps<{ url: string }>();
const input = ref(props.url);
const shown = ref("");
const frame = ref(0);
const error = ref("");

/** Only this machine, and never this very page's origin: a framed page on our origin could drive the daemon. */
function accept(raw: string): string | null {
  let u: URL;
  try {
    u = new URL(/^https?:\/\//i.test(raw) ? raw : `http://${raw}`);
  } catch {
    error.value = "Adresse invalide.";
    return null;
  }
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (!(host === "localhost" || host === "::1" || /^127(\.\d{1,3}){3}$/.test(host))) {
    error.value = "Seules les adresses locales (localhost, 127.x.x.x) sont affichées ici.";
    return null;
  }
  if (u.origin === location.origin) {
    error.value = "C'est l'adresse de Maalem lui-même : choisissez le serveur de l'application.";
    return null;
  }
  error.value = "";
  return u.href;
}
function go() {
  const u = accept(input.value.trim());
  if (u) (shown.value = u, frame.value++);
}
watch(() => props.url, (u) => ((input.value = u), go()), { immediate: true });
const external = computed(() => shown.value);
</script>

<template>
  <div class="flex h-full min-h-0 flex-col">
    <form class="flex items-center gap-2 border-b p-2" @submit.prevent="go">
      <Input v-model="input" class="h-8 font-mono text-xs" placeholder="http://127.0.0.1:3000" />
      <Button type="submit" size="icon" variant="ghost" class="size-8" title="Recharger"><RefreshCw class="size-4" /></Button>
      <a v-if="external" :href="external" target="_blank" rel="noopener noreferrer" class="grid size-8 place-items-center rounded-md hover:bg-accent" title="Ouvrir dans un onglet"><ExternalLink class="size-4" /></a>
    </form>
    <p v-if="error" class="px-3 py-2 text-xs text-red-400">{{ error }}</p>
    <p v-else-if="!shown" class="p-6 text-sm text-muted-foreground">Choisissez un serveur dans l'onglet Services, ou saisissez une adresse locale.</p>
    <iframe
      v-else
      :key="frame"
      :src="shown"
      class="min-h-0 flex-1 bg-white"
      sandbox="allow-scripts allow-forms allow-same-origin allow-popups allow-modals"
      referrerpolicy="no-referrer"
      title="Aperçu de l'application"
    />
    <p class="border-t px-3 py-1.5 text-[11px] text-muted-foreground">
      L'aperçu charge le serveur depuis votre navigateur : à distance, redirigez le port (ex. <code>ssh -L 3000:127.0.0.1:3000 …</code>). Si la page refuse d'être encadrée, utilisez « Ouvrir dans un onglet ».
    </p>
  </div>
</template>
