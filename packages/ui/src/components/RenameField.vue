<script setup lang="ts">
import { ref } from "vue";
import { useI18n } from "vue-i18n";
import { useMaalem } from "@/stores/maalem";

/** The title of the session being renamed (`store.renaming`), in place of its title: Enter or leaving it saves, Escape does not. */
const store = useMaalem();
const { t } = useI18n();
const vFocus = { mounted: (el: HTMLInputElement) => (el.focus(), el.select()) };
const id = store.renaming;
const before = store.sessions.find((s) => s.id === id)?.title ?? "";
const text = ref(before);
function commit() {
  if (!id || store.renaming !== id) return; // the blur that follows Enter or Escape
  store.renaming = null;
  const title = text.value.trim();
  if (title && title !== before) store.renameSession(id, title);
}
</script>

<template>
  <input v-model="text" v-focus class="min-w-0 flex-1 rounded border bg-background px-1.5 py-0.5 font-medium" maxlength="200" :aria-label="t('app.renameLabel')" @keydown.enter.prevent="commit" @keydown.esc.prevent="store.renaming = null" @blur="commit" />
</template>
