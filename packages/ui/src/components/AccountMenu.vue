<script setup lang="ts">
import { ArrowLeft, LogOut } from "@lucide/vue";
import { useI18n } from "vue-i18n";
import HostedService from "@/components/HostedService.vue";
import { Button } from "@/components/ui/button";
import { useMaalem } from "@/stores/maalem";

/** The account button's popover in the activity bar: who is signed in, the hosted service (admins), back to the daemons, sign out. */
const store = useMaalem();
const { t } = useI18n();
const emit = defineEmits<{ close: [] }>();
const leave = () => {
  emit("close");
  store.leaveDaemon();
};
</script>

<template>
  <div class="flex flex-col gap-3 p-3">
    <p class="text-sm text-muted-foreground">{{ t("activityBar.signedIn", { name: store.me?.name ?? "" }) }}</p>
    <HostedService v-if="store.isAdmin && !store.relay" />
    <Button v-if="store.relay" variant="outline" size="sm" class="justify-start gap-2" @click="leave"><ArrowLeft class="size-4" />{{ t("relay.back") }}</Button>
    <Button variant="outline" size="sm" class="justify-start gap-2" @click="store.logout()"><LogOut class="size-4" />{{ t("activityBar.logout") }}</Button>
  </div>
</template>
