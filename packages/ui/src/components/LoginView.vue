<script setup lang="ts">
import { KeyRound } from "@lucide/vue";
import { ref } from "vue";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useMaalem } from "@/stores/maalem";
import { useI18n } from "vue-i18n";

const store = useMaalem();
const { t } = useI18n();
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
      <i18n-t keypath="login.intro" tag="p" class="text-sm text-muted-foreground"><template #file><code>owner.token</code></template></i18n-t>
      <Input v-model="token" type="password" autocomplete="off" placeholder="mlm_…" class="font-mono text-xs" autofocus />
      <p v-if="store.loginError" class="text-sm text-red-400">{{ store.loginError }}</p>
      <Button type="submit" :disabled="busy || !token.trim()">{{ t("login.submit") }}</Button>
    </form>
  </div>
</template>
