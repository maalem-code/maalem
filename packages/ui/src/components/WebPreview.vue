<script setup lang="ts">
import { ExternalLink, RefreshCw } from "@lucide/vue";
import { computed, ref, watch } from "vue";
import { I18nT, useI18n } from "vue-i18n";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const props = defineProps<{ url: string }>();
const { t } = useI18n();
const input = ref(props.url);
const shown = ref("");
const frame = ref(0);
/** Message key of the current error (translated at render time so it follows the language). */
const error = ref("");

/** Only this machine, and never this very page's origin: a framed page on our origin could drive the daemon. */
function accept(raw: string): string | null {
  let u: URL;
  try {
    u = new URL(/^https?:\/\//i.test(raw) ? raw : `http://${raw}`);
  } catch {
    error.value = "webPreview.invalidAddress";
    return null;
  }
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (!(host === "localhost" || host === "::1" || /^127(\.\d{1,3}){3}$/.test(host))) {
    error.value = "webPreview.localOnly";
    return null;
  }
  if (u.origin === location.origin) {
    error.value = "webPreview.selfOrigin";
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
      <Button type="submit" size="icon" variant="ghost" class="size-8" :title="t('webPreview.reload')"><RefreshCw class="size-4" /></Button>
      <a v-if="external" :href="external" target="_blank" rel="noopener noreferrer" class="grid size-8 place-items-center rounded-md hover:bg-accent" :title="t('webPreview.openInTab')"><ExternalLink class="size-4" /></a>
    </form>
    <p v-if="error" class="px-3 py-2 text-xs text-red-400">{{ t(error) }}</p>
    <p v-else-if="!shown" class="p-6 text-sm text-muted-foreground">{{ t("webPreview.pickServer") }}</p>
    <iframe
      v-else
      :key="frame"
      :src="shown"
      class="min-h-0 flex-1 bg-white"
      sandbox="allow-scripts allow-forms allow-same-origin allow-popups allow-modals"
      referrerpolicy="no-referrer"
      :title="t('webPreview.frameTitle')"
    />
    <p class="border-t px-3 py-1.5 text-[0.6875rem] text-muted-foreground">
      <I18nT keypath="webPreview.footer" scope="global" tag="span"><template #code><code>ssh -L 3000:127.0.0.1:3000 …</code></template></I18nT>
    </p>
  </div>
</template>
