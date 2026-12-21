<script setup lang="ts">
import { Cloud } from "@lucide/vue";
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { useMaalem } from "@/stores/maalem";

/** The hosted service of this daemon: one switch for the public service, a custom address under "Advanced". */
const DEFAULT_URL = "https://maalem.dev";
const KEY = "maalem.relay.url";

const store = useMaalem();
const { t } = useI18n();
const link = computed(() => store.relayLink);
const originOf = (u: string) => new URL(u).origin;
const attached = computed(() => link.value.state !== "off" && link.value.state !== "error");

// the custom address (empty = the public service), remembered in this browser
const custom = ref(localStorage.getItem(KEY) ?? "");
watch(custom, (v) => (v.trim() ? localStorage.setItem(KEY, v.trim()) : localStorage.removeItem(KEY)));
const target = computed(() => custom.value.trim() || DEFAULT_URL);
// a half-typed address must not break the page
const host = computed(() => {
  try {
    return new URL(target.value).host;
  } catch {
    return target.value;
  }
});
const valid = computed(() => /^https?:\/\/[^/\s]+/.test(target.value));
const advancedOpen = ref(!!custom.value);
const flip = () => (attached.value ? store.disconnectRelay() : valid.value && store.connectRelay(target.value));
</script>

<template>
  <section class="flex flex-col gap-2 rounded-lg border p-3">
    <h3 class="flex items-center gap-2 text-sm font-semibold"><Cloud class="size-4" />{{ t("hosted.title") }}</h3>
    <p class="text-xs text-muted-foreground">{{ t("hosted.intro") }}</p>
    <label class="flex cursor-pointer items-center justify-between gap-3 text-sm">
      <span class="min-w-0 truncate font-medium">{{ attached ? link.state === "online" ? t("hosted.on", { host }) : t("hosted.attaching", { host }) : t("hosted.toggle", { host }) }}</span>
      <button
        type="button"
        role="switch"
        :aria-checked="attached"
        :aria-label="t('hosted.toggle', { host })"
        :class="cn('relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors focus-visible:outline-2 focus-visible:outline-ring', attached ? 'border-primary bg-primary' : 'bg-muted')"
        @click="flip"
      >
        <span :class="cn('inline-block size-4 rounded-full bg-background shadow transition-transform', attached ? 'translate-x-4' : 'translate-x-0.5')" />
      </button>
    </label>
    <template v-if="link.state === 'pairing'">
      <p class="text-sm">{{ t("hosted.pairing", { url: originOf(link.verifyUrl), code: link.code }) }}</p>
      <a :href="link.verifyUrl" target="_blank" rel="noopener" class="text-sm underline">{{ t("hosted.openLink") }}</a>
    </template>
    <p v-else-if="link.state === 'connecting'" class="text-sm text-muted-foreground">{{ t("hosted.connecting", { url: link.url }) }}</p>
    <p v-else-if="link.state === 'online'" class="text-sm text-emerald-500">{{ t("hosted.online", { url: link.url }) }}</p>
    <p v-else-if="link.state === 'error'" class="text-sm text-red-400">{{ t("hosted.error", { message: link.message }) }}</p>
    <details class="text-sm" :open="advancedOpen" @toggle="advancedOpen = ($event.target as HTMLDetailsElement).open">
      <summary class="cursor-pointer select-none text-xs text-muted-foreground hover:text-foreground">{{ t("hosted.advanced") }}</summary>
      <div class="mt-2 flex flex-col gap-1">
        <label class="text-xs text-muted-foreground" for="hosted-url">{{ t("hosted.customUrl") }}</label>
        <Input id="hosted-url" v-model="custom" type="url" class="h-8 text-sm" :placeholder="DEFAULT_URL" :disabled="attached" />
        <p v-if="attached" class="text-xs text-muted-foreground">{{ t("hosted.detachToChange") }}</p>
      </div>
    </details>
  </section>
</template>
