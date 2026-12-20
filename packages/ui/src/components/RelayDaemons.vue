<script setup lang="ts">
import { Laptop, LogOut } from "@lucide/vue";
import { useI18n } from "vue-i18n";
import { Button } from "@/components/ui/button";
import { useMaalem } from "@/stores/maalem";

const store = useMaalem();
const { t } = useI18n();
</script>

<template>
  <div class="mx-auto flex h-full w-full max-w-lg flex-col gap-4 overflow-auto p-6">
    <header class="flex items-center justify-between gap-2">
      <div>
        <h1 class="flex items-center gap-2 text-lg font-semibold tracking-tight"><Laptop class="size-5" />{{ t("relay.title") }}</h1>
        <p v-if="store.relay" class="text-xs text-muted-foreground">{{ t("relay.signedInAs", { login: store.relay.user.login }) }}</p>
      </div>
      <Button size="sm" variant="ghost" @click="store.logout()"><LogOut class="size-4" />{{ t("relay.signOut") }}</Button>
    </header>
    <p class="text-sm text-muted-foreground">{{ t("relay.intro") }}</p>
    <p v-if="store.relay && !store.relay.daemons.length" class="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">{{ t("relay.none") }}</p>
    <ul class="flex flex-col gap-2">
      <li v-for="d in store.relay?.daemons" :key="d.id" class="rounded-lg border bg-card p-3">
        <div class="flex items-center gap-2">
          <span class="size-2 rounded-full" :class="d.online ? 'bg-emerald-500' : 'bg-muted-foreground/40'" />
          <span class="min-w-0 flex-1 truncate font-medium">{{ d.name }}</span>
          <span class="text-xs text-muted-foreground">{{ d.online ? t("relay.online") : t("relay.offline") }} · {{ t("relay.sessions", d.sessions.length) }}</span>
          <Button size="sm" :disabled="!d.online" @click="store.chooseDaemon(d.id)">{{ t("relay.open") }}</Button>
        </div>
        <ul v-if="d.sessions.length" class="mt-2 flex flex-col gap-0.5 text-xs text-muted-foreground">
          <li v-for="s in d.sessions.slice(0, 5)" :key="s.id" class="flex gap-2"><span class="min-w-0 flex-1 truncate">{{ s.title }}</span><span>{{ s.state }}</span></li>
        </ul>
      </li>
    </ul>
  </div>
</template>
