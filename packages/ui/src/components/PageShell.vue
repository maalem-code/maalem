<script setup lang="ts">
// The frame every full page shares (team, settings, usage, workspace, task, history…):
// a fixed header (optional back arrow, title, actions on the right) over a scrolling,
// centred body. Pages differ by what they put inside, not by how they are laid out.
import { ArrowLeft } from "@lucide/vue";
import { useI18n } from "vue-i18n";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useMaalem } from "@/stores/maalem";

withDefaults(defineProps<{ title?: string; back?: boolean | (() => void); wide?: boolean }>(), { title: "", back: false, wide: false });
const store = useMaalem();
const { t } = useI18n();
</script>

<template>
  <div class="flex h-full min-h-0 flex-col">
    <header class="window-bar flex min-h-12 shrink-0 items-center gap-2 border-b px-4 py-2 md:px-6">
      <Button v-if="back" size="icon" variant="ghost" class="-ml-2 size-8" :title="t('common.back')" @click="typeof back === 'function' ? back() : (store.view = { kind: 'session' })"><ArrowLeft class="size-4" /></Button>
      <slot name="title"><h2 class="min-w-0 flex-1 truncate text-base font-semibold tracking-tight">{{ title }}</h2></slot>
      <div class="ml-auto flex shrink-0 items-center gap-2"><slot name="actions" /></div>
    </header>
    <div class="min-h-0 flex-1 overflow-y-auto">
      <div :class="cn('mx-auto flex flex-col gap-6 p-4 md:p-6', wide ? 'max-w-4xl' : 'max-w-3xl')"><slot /></div>
    </div>
  </div>
</template>
