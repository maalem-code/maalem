<script setup lang="ts">
import { Boxes, History } from "@lucide/vue";
import { ref } from "vue";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { wizardOpen } from "@/lib/onboarding";
import { useMaalem } from "@/stores/maalem";
import { useI18n } from "vue-i18n";

const store = useMaalem();
const { t } = useI18n();
const name = ref("");
function create() {
  if (name.value.trim()) store.createWorkspace(name.value.trim());
}
</script>

<template>
  <div class="grid h-full place-items-center p-6">
    <div class="flex w-full max-w-md flex-col gap-4">
      <Boxes class="size-8 text-muted-foreground" />
      <h2 class="text-xl font-semibold">{{ t("workspaceWelcome.title") }}</h2>
      <p class="text-sm text-muted-foreground">{{ t("workspaceWelcome.intro") }}</p>
      <form v-if="store.isAdmin" class="flex gap-2" @submit.prevent="create">
        <Input v-model="name" autofocus :placeholder="t('workspaceWelcome.namePlaceholder')" />
        <Button type="submit" :disabled="!name.trim()">{{ t("workspaceWelcome.create") }}</Button>
      </form>
      <p v-else class="text-sm">{{ t("workspaceWelcome.noneYet") }}</p>
      <button v-if="store.isAdmin && store.withHistory.length" type="button" class="flex items-center gap-2 text-sm text-muted-foreground underline hover:text-foreground" @click="wizardOpen = true"><History class="size-4" /> {{ t("recover.link") }}</button>
    </div>
  </div>
</template>
