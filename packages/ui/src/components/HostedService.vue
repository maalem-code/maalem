<script setup lang="ts">
import { Cloud } from "@lucide/vue";
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useMaalem } from "@/stores/maalem";

const store = useMaalem();
const { t } = useI18n();
const url = ref("");
const link = computed(() => store.relayLink);
const originOf = (u: string) => new URL(u).origin;
const attached = computed(() => link.value.state !== "off" && link.value.state !== "error");
</script>

<template>
  <section class="flex flex-col gap-2 rounded-lg border p-4">
    <h3 class="flex items-center gap-2 text-sm font-semibold"><Cloud class="size-4" />{{ t("hosted.title") }}</h3>
    <p class="text-sm text-muted-foreground">{{ t("hosted.intro") }}</p>
    <p v-if="link.state === 'off'" class="text-sm">{{ t("hosted.off") }}</p>
    <template v-else-if="link.state === 'pairing'">
      <p class="text-sm">{{ t("hosted.pairing", { url: originOf(link.verifyUrl), code: link.code }) }}</p>
      <a :href="link.verifyUrl" target="_blank" rel="noopener" class="text-sm underline">{{ t("hosted.openLink") }}</a>
    </template>
    <p v-else-if="link.state === 'connecting'" class="text-sm">{{ t("hosted.connecting", { url: link.url }) }}</p>
    <p v-else-if="link.state === 'online'" class="text-sm text-emerald-500">{{ t("hosted.online", { url: link.url }) }}</p>
    <p v-else-if="link.state === 'error'" class="text-sm text-red-400">{{ t("hosted.error", { message: link.message }) }}</p>
    <form v-if="!attached" class="flex gap-2" @submit.prevent="url.trim() && store.connectRelay(url.trim())">
      <Input v-model="url" type="url" class="h-8 text-sm" :placeholder="t('hosted.urlPlaceholder')" />
      <Button size="sm" type="submit" :disabled="!url.trim()">{{ t("hosted.connect") }}</Button>
    </form>
    <div v-else><Button size="sm" variant="outline" @click="store.disconnectRelay()">{{ t("hosted.disconnect") }}</Button></div>
  </section>
</template>
