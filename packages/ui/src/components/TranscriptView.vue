<script setup lang="ts">
import { formatTag } from "@/i18n";
import { useI18n } from "vue-i18n";
import WorkingIndicator from "./WorkingIndicator.vue";
import Loading from "./Loading.vue";
import { Brain, CheckCircle2, Circle, CircleDot, Info, Loader2, X } from "@lucide/vue";
import { computed, nextTick, onActivated, onBeforeUnmount, onMounted, ref, watch } from "vue";
import Markdown from "./Markdown.vue";
import PermissionCard from "./PermissionCard.vue";
import ToolGroup from "./ToolGroup.vue";
import TurnChanges from "./TurnChanges.vue";
import { cn } from "@/lib/utils";
import { copyText, openMenu } from "@/lib/contextmenu";
import { sessionFileOf, type FileLink } from "@/lib/filelink";
import { ago } from "@/lib/sessionmeta";
import { groupTools } from "@/lib/toolview";
import { tailStart } from "@/lib/transcripttail";
import { useEditor } from "@/stores/editor";
import { useMaalem } from "@/stores/maalem";
import { toast } from "vue-sonner";

const store = useMaalem();
const editor = useEditor();
const { t, locale } = useI18n();
const box = ref<HTMLElement>();
const allBlocks = computed(() => groupTools(store.transcript));
// only the last turns are drawn; older ones on demand (a long session made opening it very slow)
const TURNS = 6;
const shownTurns = ref(TURNS);
watch(() => store.selectedId, () => (shownTurns.value = TURNS));
const tail = computed(() => tailStart(allBlocks.value, shownTurns.value));
const blocks = computed(() => (tail.value.start ? allBlocks.value.slice(tail.value.start) : allBlocks.value));
async function showMore(all: boolean) {
  const el = box.value;
  const before = el ? el.scrollHeight - el.scrollTop : 0;
  shownTurns.value = all ? Number.MAX_SAFE_INTEGER : shownTurns.value + 10;
  await nextTick();
  if (el) el.scrollTop = el.scrollHeight - before; // keep what the reader was looking at in place
}
const roots = computed(() => [store.selected?.cwd ?? "", ...(store.selected?.mounts.map((m) => m.worktree) ?? [])]);
// a file the agent links to opens in a tab, at its line
function openLinked(link: FileLink) {
  const s = store.selected;
  if (!s) return;
  const path = sessionFileOf(link.path, s, store.files[s.id]);
  if (path) editor.openSessionFile(s.id, path, link.line);
  else toast.warning(t("transcriptView.notASessionFile", { path: link.path }));
}
// notices the reader closed, remembered per session
const dismissed = ref(new Set<string>());
const dkey = computed(() => `maalem.dismissed.${store.selectedId}`);
watch(dkey, () => (dismissed.value = new Set(JSON.parse(localStorage.getItem(dkey.value) ?? "[]"))), { immediate: true });
function dismiss(k: string) {
  dismissed.value = new Set(dismissed.value).add(k);
  localStorage.setItem(dkey.value, JSON.stringify([...dismissed.value]));
}
// right click on a message: copy it (the selection if there is one)
function textMenu(e: MouseEvent, text: string, what: string) {
  const sel = getSelection()?.toString().trim();
  openMenu(e, [
    !!sel && { label: t("transcriptView.copySelection"), action: () => copyText(sel) },
    { label: t(what === "message" ? "transcriptView.copyMessage" : "transcriptView.copyReply"), action: () => copyText(text) },
  ]);
}
// a slow clock: "il y a 5 min" stays right while the page is open
const now = ref(Date.now());
const clock = setInterval(() => (now.value = Date.now()), 30_000);
onBeforeUnmount(() => clearInterval(clock));
// "Reprendre le tour" is offered on the last interruption only, while nothing happened since
const resumable = computed(() => {
  const items = store.transcript;
  const last = items[items.length - 1];
  return last?.kind === "note" && last.action === "continue" && !working.value ? last.key : "";
});
// The agent's logins are offered on the last request only, until a login was started after it
const loginOffer = computed(() => {
  const items = store.transcript;
  let at = -1;
  for (let i = 0; i < items.length; i++) {
    const it = items[i]!;
    if (it.kind === "note" && it.action === "login") at = i;
  }
  if (at < 0 || !store.isAdmin) return "";
  const later = items.slice(at + 1).some((it) => it.kind === "note" && it.login);
  return later ? "" : items[at]!.key;
});
const working = computed(() => store.selected?.state === "working");
// when the turn began: the last prompt of the session
const turnStart = computed(() => {
  const list = store.events[store.selectedId ?? ""] ?? [];
  for (let i = list.length - 1; i >= 0; i--) if (list[i]!.kind === "user_prompt") return list[i]!.ts;
  return undefined;
});
const lastKey = computed(() => {
  const b = blocks.value[blocks.value.length - 1];
  return b ? (b.kind === "item" ? b.item.key : b.key) : "";
});
/** Reasoning is folded away unless the reader opens it; the latest one is "in progress" while the agent works. */
const openThoughts = ref<Record<string, boolean>>({});

// Follow the agent unless the reader scrolled up. Whether we follow is decided by where the reader left the scroll
// (the scroll event), never by how much content just arrived: a long block must not make us lose the bottom.
const content = ref<HTMLElement>();
const pinned = ref(true);
const onScroll = () => {
  const el = box.value;
  if (el && el.clientHeight) pinned.value = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
};
async function toEnd() {
  await nextTick();
  const el = box.value;
  if (el && el.clientHeight) el.scrollTop = el.scrollHeight;
}
watch(() => store.transcript.length && store.transcript[store.transcript.length - 1]!.key, () => pinned.value && toEnd());
// the text of the last items grows while the agent streams
watch(() => store.transcript.map((i) => ("text" in i ? i.text.length : "output" in i ? (i.output?.length ?? 0) + i.status : 0)).join("|"), () => pinned.value && toEnd());
// a session opened (or switched to) starts at its end; so does a prompt the reader just sent
watch(() => store.selectedId, () => { pinned.value = true; void toEnd(); });
watch(() => [...store.transcript].reverse().find((i) => i.kind === "user")?.key, () => { pinned.value = true; void toEnd(); });
// layout that settles after the data (markdown, code blocks, a tab brought back to the front)
let watcher: ResizeObserver | undefined;
onMounted(() => {
  void toEnd();
  if (content.value && typeof ResizeObserver !== "undefined") {
    watcher = new ResizeObserver(() => pinned.value && toEnd());
    watcher.observe(content.value);
    if (box.value) watcher.observe(box.value);
  }
});
onActivated(() => pinned.value && toEnd());
onBeforeUnmount(() => watcher?.disconnect());
const loadingLabel = computed(() => {
  const load = store.loading;
  if (load?.step === "events") return t("transcriptView.load.events", { got: load.got.toLocaleString(locale.value), total: load.total.toLocaleString(locale.value) });
  return load ? t(`transcriptView.load.${load.step}`) : "";
});
const loadingProgress = computed(() => (store.loading?.step === "events" ? store.loading.got / store.loading.total : undefined));
// the older conversation a first load left out, fetched when asked
const leftOut = computed(() => store.partial[store.selectedId ?? ""] !== undefined);
const fetching = computed(() => store.older[store.selectedId ?? ""]);
/** Where the reader was (distance to the end) when they asked, until it arrives. */
let askedAt: number | undefined;
function loadOlder() {
  const el = box.value;
  askedAt = el ? el.scrollHeight - el.scrollTop : 0;
  pinned.value = false;
  store.loadEarlier();
}
watch(() => store.selectedId, () => (askedAt = undefined));
watch(leftOut, async (out) => {
  if (out || askedAt === undefined) return;
  const before = askedAt;
  askedAt = undefined;
  shownTurns.value += 10;
  await nextTick();
  const el = box.value;
  if (el) el.scrollTop = el.scrollHeight - before;
});
const planIcon = (s: string) => (s === "completed" ? CheckCircle2 : s === "in_progress" ? CircleDot : Circle);
</script>

<template>
  <div ref="box" class="h-full overflow-y-auto px-4 py-3" @scroll.passive="onScroll">
    <Loading v-if="store.loading && (store.loading.step === 'events' || !store.transcript.length)" :label="loadingLabel" :progress="loadingProgress" />
    <p v-else-if="!store.transcript.length" class="text-sm text-muted-foreground">{{ t("transcriptView.empty") }}</p>
    <div v-show="store.loading?.step !== 'events'" ref="content" class="mx-auto flex max-w-3xl flex-col gap-2.5">
      <div v-if="tail.hiddenTurns" class="flex items-center justify-center gap-2 text-xs text-muted-foreground">
        <span>{{ t("transcriptView.hiddenTurns", { count: tail.hiddenTurns }) }}</span>
        <button type="button" class="rounded border px-2 py-0.5 hover:bg-accent" @click="showMore(false)">{{ t("transcriptView.showMore") }}</button>
        <button type="button" class="rounded border px-2 py-0.5 hover:bg-accent" @click="showMore(true)">{{ t("transcriptView.showAll") }}</button>
      </div>
      <div v-else-if="leftOut" class="flex items-center justify-center gap-2 text-xs text-muted-foreground">
        <template v-if="fetching">
          <Loader2 class="size-3 animate-spin motion-reduce:animate-none" aria-hidden="true" />
          <span role="status">{{ t("transcriptView.older.loading") }}<template v-if="fetching.total"> {{ Math.floor((fetching.got / fetching.total) * 100) }} %</template></span>
        </template>
        <button v-else type="button" class="rounded border px-2 py-0.5 hover:bg-accent" @click="loadOlder">{{ t("transcriptView.older.load") }}</button>
      </div>
      <template v-for="b in blocks" :key="b.kind === 'item' ? b.item.key : b.key">
        <ToolGroup v-if="b.kind === 'tools'" :tools="b.tools" :roots="roots" :live="working && b.key === lastKey || (working && b.tools.some((t) => t.key === lastKey))" />
        <template v-else>
          <div v-if="b.item.kind === 'user'" class="flex flex-col items-end gap-1 self-end" @contextmenu="textMenu($event, (b.item as { text: string }).text, 'message')" style="max-width: 85%">
            <span v-if="b.item.by" class="text-[0.6875rem] text-muted-foreground">{{ store.userName(b.item.by) }}</span>
            <div class="rounded-xl bg-muted px-3 py-1.5 text-[0.8125rem] leading-relaxed whitespace-pre-wrap break-words">{{ b.item.text }}</div>
          </div>
          <div v-else-if="b.item.kind === 'agent'" @contextmenu="textMenu($event, (b.item as { text: string }).text, 'reply')">
            <Markdown :text="b.item.text" @file="openLinked" />
            <p v-if="!(working && b.item.key === lastKey) && ago(b.item.ts, now)" class="mt-0.5 text-[0.6875rem] text-muted-foreground/70" :title="new Date(b.item.ts).toLocaleString(formatTag)">{{ ago(b.item.ts, now) }}</p>
          </div>
          <div v-else-if="b.item.kind === 'thought'" class="text-sm">
            <button type="button" class="flex items-center gap-1.5 text-muted-foreground hover:text-foreground" @click="openThoughts[b.item.key] = !openThoughts[b.item.key]">
              <Brain class="size-3.5" /> {{ t("transcriptView.thought") }}
              <Loader2 v-if="working && b.item.key === lastKey" class="size-3 animate-spin" />
            </button>
            <div v-if="openThoughts[b.item.key]" class="mt-1.5 border-l-2 pl-3 italic text-muted-foreground whitespace-pre-wrap">{{ b.item.text }}</div>
          </div>
          <PermissionCard v-else-if="b.item.kind === 'permission'" :item="b.item" />
          <TurnChanges v-else-if="b.item.kind === 'changes'" :item="b.item" />
          <ul v-else-if="b.item.kind === 'plan'" class="flex flex-col gap-1 rounded-lg border bg-card/40 p-3 text-sm">
            <li v-for="(e, i) in b.item.entries" :key="i" :class="cn('flex items-start gap-2', e.status === 'completed' && 'text-muted-foreground line-through')">
              <component :is="planIcon(e.status)" :class="cn('mt-0.5 size-4 shrink-0', e.status === 'completed' ? 'text-emerald-400' : e.status === 'in_progress' ? 'text-sky-400' : 'text-muted-foreground')" />
              {{ e.content }}
            </li>
          </ul>
          <div v-else-if="b.item.kind === 'notice'" v-show="!dismissed.has(b.item.key)" class="flex">
            <span class="inline-flex max-w-full items-center gap-1.5 rounded-full border px-2 py-0.5 text-[0.6875rem] text-muted-foreground">
              <Info class="size-3 shrink-0" />
              <span>{{ b.item.title }}</span>
              <a v-if="b.item.url" :href="b.item.url" target="_blank" rel="noopener noreferrer" class="underline-offset-2 hover:text-foreground hover:underline" :title="t('transcriptView.openTitle')">{{ t("transcriptView.open") }}</a>
              <button type="button" class="grid size-4 place-items-center rounded-full hover:bg-accent" :aria-label="t('transcriptView.dismiss')" :title="t('transcriptView.dismiss')" @click="dismiss(b.item.key)"><X class="size-3" /></button>
            </span>
          </div>
          <div v-else-if="b.item.kind === 'note'" :class="cn('text-center text-xs text-muted-foreground', b.item.tone === 'error' && 'text-red-400', b.item.tone === 'warn' && 'text-amber-300')">
            {{ b.item.text }}
            <template v-if="b.item.action === 'login' && b.item.key === loginOffer">
              <button v-for="m in b.item.logins" :key="m.id" type="button" class="ml-2 rounded border border-amber-300/40 px-2 py-0.5 text-amber-200 hover:bg-amber-300/10" @click="store.agentLogin(m.id)">{{ m.name }}</button>
            </template>
            <span v-else-if="b.item.action === 'login' && !store.isAdmin" class="ml-1">{{ t("transcriptView.loginAdminOnly") }}</span>
            <button v-if="b.item.action === 'continue' && b.item.key === resumable" type="button" class="ml-2 rounded border border-amber-300/40 px-2 py-0.5 text-amber-200 hover:bg-amber-300/10" @click="store.prompt(t('transcriptView.resumePrompt'))">{{ t("transcriptView.resumeTurn") }}</button>
          </div>
        </template>
      </template>
      <WorkingIndicator v-if="working" :since="turnStart" />
    </div>
  </div>
</template>
