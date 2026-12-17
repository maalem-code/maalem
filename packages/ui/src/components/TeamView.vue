<script setup lang="ts">
import { Check, Copy, KeyRound, ShieldCheck, UserMinus, UserPlus } from "@lucide/vue";
import { computed, ref } from "vue";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import ExtensionsList from "./ExtensionsList.vue";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { useMaalem } from "@/stores/maalem";

const store = useMaalem();
const name = ref("");
const email = ref("");
const role = ref<"member" | "admin">("member");
const copied = ref(false);
const active = computed(() => store.users.filter((u) => !u.revoked));
const former = computed(() => store.users.filter((u) => u.revoked));
const loginLink = computed(() => (store.issued ? `${location.origin}/#token=${store.issued.token}` : ""));

function create() {
  if (!name.value.trim()) return;
  store.teamAction({ t: "user_create", name: name.value.trim(), ...(email.value.trim() ? { email: email.value.trim() } : {}), role: role.value });
  name.value = email.value = "";
}
async function copy(text: string) {
  await navigator.clipboard?.writeText(text).catch(() => {});
  copied.value = true;
  setTimeout(() => (copied.value = false), 1500);
}
function revoke(id: string, n: string) {
  if (confirm(`Révoquer ${n} ? Son jeton cesse de fonctionner tout de suite ; son nom reste sur ce qu'il a fait.`)) store.teamAction({ t: "user_revoke", id });
}
const ago = (t?: number) => (t ? new Date(t).toLocaleString() : "jamais");
</script>

<template>
  <div class="h-full overflow-y-auto">
    <div class="mx-auto flex max-w-3xl flex-col gap-5 p-6">
      <div>
        <h2 class="text-lg font-semibold tracking-tight">Équipe</h2>
        <p class="text-sm text-muted-foreground">
          Chaque personne a son jeton. Son nom apparaît sur ses sessions, ses prompts, ses commentaires de revue, ses décisions et ses commits (l'auteur du commit est la personne, le committer reste l'identité git de la machine).
          Les pull requests, elles, sont ouvertes avec le compte <code>gh</code> de la machine.
        </p>
      </div>

      <div v-if="store.issued" class="flex flex-col gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 text-sm">
        <p class="font-medium">Jeton de {{ store.issued.name }} : à transmettre maintenant, il ne sera plus affiché.</p>
        <code class="break-all rounded bg-background/60 p-2 text-xs">{{ store.issued.token }}</code>
        <div class="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" @click="copy(store.issued.token)"><component :is="copied ? Check : Copy" class="size-3.5" /> Copier le jeton</Button>
          <Button size="sm" variant="outline" @click="copy(loginLink)">Copier le lien de connexion</Button>
          <Button size="sm" variant="ghost" class="ml-auto" @click="store.dismissIssued()">J'ai noté le jeton</Button>
        </div>
        <p class="text-xs text-muted-foreground">Le lien contient le jeton : ne le publiez pas. Il ouvre la session puis efface le jeton de l'adresse.</p>
      </div>

      <form v-if="store.isAdmin" class="flex flex-wrap items-end gap-2 rounded-lg border p-3" @submit.prevent="create">
        <div class="flex min-w-40 flex-1 flex-col gap-1"><label class="text-xs text-muted-foreground">Nom</label><Input v-model="name" class="h-8 text-sm" placeholder="Bob" /></div>
        <div class="flex min-w-40 flex-1 flex-col gap-1"><label class="text-xs text-muted-foreground">E-mail (signature des commits)</label><Input v-model="email" class="h-8 text-sm" type="email" placeholder="bob@exemple.fr" /></div>
        <select v-model="role" class="h-8 rounded-md border bg-background px-2 text-sm"><option value="member">membre</option><option value="admin">admin</option></select>
        <Button type="submit" size="sm" :disabled="!name.trim()"><UserPlus class="size-4" /> Inviter</Button>
      </form>
      <p v-else class="rounded border border-dashed p-3 text-xs text-muted-foreground">Seuls les administrateurs gèrent l'équipe et les dépôts. Vous pouvez renouveler votre propre jeton.</p>

      <ul class="flex flex-col gap-2">
        <li v-for="u in active" :key="u.id" class="flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-sm">
          <span :class="cn('size-2 rounded-full', u.online ? 'bg-emerald-500' : 'bg-muted-foreground/40')" :title="u.online ? 'connecté' : 'hors ligne'" />
          <span class="font-medium">{{ u.name }}</span>
          <Badge v-if="u.id === store.me?.id" variant="secondary" class="text-[10px]">vous</Badge>
          <Badge :variant="u.role === 'admin' ? 'default' : 'outline'" class="text-[10px]"><ShieldCheck v-if="u.role === 'admin'" class="mr-0.5 size-3" />{{ u.role === "admin" ? "admin" : "membre" }}</Badge>
          <span class="text-xs text-muted-foreground">{{ u.email ?? "pas d'e-mail" }} · vu {{ ago(u.lastSeen) }}</span>
          <span class="ml-auto flex gap-1">
            <Button v-if="store.isAdmin || u.id === store.me?.id" size="sm" variant="ghost" title="Générer un nouveau jeton (l'ancien cesse de fonctionner)" @click="store.teamAction({ t: 'user_rotate', id: u.id })"><KeyRound class="size-3.5" /> Nouveau jeton</Button>
            <Button v-if="store.isAdmin" size="sm" variant="ghost" @click="store.teamAction({ t: 'user_update', id: u.id, role: u.role === 'admin' ? 'member' : 'admin' })">{{ u.role === "admin" ? "Rendre membre" : "Rendre admin" }}</Button>
            <Button v-if="store.isAdmin" size="sm" variant="ghost" class="text-red-400" @click="revoke(u.id, u.name)"><UserMinus class="size-3.5" /> Révoquer</Button>
          </span>
        </li>
      </ul>
      <div v-if="former.length" class="text-xs text-muted-foreground">Anciens membres (leur nom reste sur leur travail) : {{ former.map((u) => u.name).join(", ") }}</div>
      <ExtensionsList class="mt-4 border-t pt-4" />
    </div>
  </div>
</template>
