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
          <span class="text-xs text-muted-foreground">{{ d.online ? t("relay.online") : t("relay.offline") }} · {{ t("relay.workspaces", d.workspaces.length) }}</span>
          <Button size="sm" :disabled="!d.online" @click="store.chooseDaemon(d.id)">{{ t("relay.open") }}</Button>
        </div>
        <ul v-if="d.workspaces.length" class="mt-2 flex flex-wrap gap-1.5">
          <li v-for="w in d.workspaces.slice(0, 12)" :key="w.id">
            <button type="button" class="rounded-md border bg-background px-2 py-1 text-xs hover:bg-accent disabled:opacity-50" :disabled="!d.online" :title="t('relay.openWorkspace', { name: w.name })" @click="store.chooseDaemon(d.id, w.id)">{{ w.name }}</button>
          </li>
        </ul>
      </li>
    </ul>
  </div>
</template>
