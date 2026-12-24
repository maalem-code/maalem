<script setup lang="ts">
import SelectMenu from "./SelectMenu.vue";
import type { ApiOperation, ApiResult } from "@maalem/protocol";
import { Loader2, Plus, Send, Trash2 } from "@lucide/vue";
import { computed, reactive, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { baseFor, buildUrl, headersFor, paramKey, prettyBody, withoutSecrets, type Values } from "@/lib/apirequest";
import { cn } from "@/lib/utils";
import { useMaalem } from "@/stores/maalem";

const props = defineProps<{ base: string }>();
const store = useMaalem();
const { t } = useI18n();
const sid = computed(() => store.selectedId ?? "");

const source = ref("");
const loaded = computed(() => store.apiSpecs[sid.value]);
const filter = ref("");
const origin = ref(props.base || "http://127.0.0.1:3000");
watch(() => props.base, (b) => b && (origin.value = b));

const method = ref("GET");
const url = ref("");
const values = reactive<Values>({});
const headers = ref<{ name: string; value: string }[]>([]);
const body = ref("");
const op = ref<ApiOperation>();
const busy = ref(false);
const out = ref<{ result?: ApiResult; error?: string }>();
const showHeaders = ref(false);

// history of this browser, per session, without credentials
const HKEY = () => `maalem.api.history.${sid.value}`;
const history = ref<{ method: string; url: string; headers: { name: string; value: string }[]; body: string; status?: number }[]>([]);
watch(sid, () => (history.value = JSON.parse(localStorage.getItem(HKEY()) ?? "[]")), { immediate: true });
function remember(status?: number) {
  const e = { method: method.value, url: url.value, headers: withoutSecrets(headers.value), body: body.value.slice(0, 20_000), ...(status ? { status } : {}) };
  history.value = [e, ...history.value.filter((h) => !(h.method === e.method && h.url === e.url))].slice(0, 30);
  localStorage.setItem(HKEY(), JSON.stringify(history.value));
}

const groups = computed(() => {
  const q = filter.value.trim().toLowerCase();
  const m = new Map<string, ApiOperation[]>();
  for (const o of loaded.value?.spec.operations ?? []) {
    if (q && !`${o.method} ${o.path} ${o.summary} ${o.id}`.toLowerCase().includes(q)) continue;
    const tag = o.tag || t("apiClient.otherTag");
    (m.get(tag) ?? m.set(tag, []).get(tag)!).push(o);
  }
  return [...m];
});

function pick(o: ApiOperation) {
  op.value = o;
  method.value = o.method;
  for (const k of Object.keys(values)) delete values[k];
  for (const p of o.params) if (p.example !== undefined) values[paramKey(p)] = p.example;
  body.value = o.body?.example ?? "";
  headers.value = [];
  refreshUrl();
}
function refreshUrl() {
  if (!op.value) return;
  url.value = buildUrl(baseFor(loaded.value?.spec.servers[0], origin.value), op.value, values).url;
}
watch(origin, refreshUrl);
watch(values, refreshUrl, { deep: true });

async function send() {
  if (busy.value || !url.value.trim()) return;
  busy.value = true;
  out.value = undefined;
  const hs = op.value ? headersFor(op.value, values, headers.value) : headers.value.filter((h) => h.name.trim());
  if (!op.value && body.value && !hs.some((h) => h.name.toLowerCase() === "content-type")) hs.push({ name: "Content-Type", value: "application/json" });
  out.value = await store.apiRequest({ method: method.value, url: url.value.trim(), headers: hs, ...(body.value && method.value !== "GET" ? { body: body.value } : {}) });
  remember(out.value.result?.status);
  busy.value = false;
}
function replay(h: (typeof history.value)[number]) {
  op.value = undefined;
  method.value = h.method;
  url.value = h.url;
  headers.value = h.headers.map((x) => ({ ...x }));
  body.value = h.body;
}
const pretty = computed(() => (out.value?.result ? prettyBody(out.value.result.headers, out.value.result.body) : undefined));
const tone = (s: number) => (s < 300 ? "text-emerald-400" : s < 400 ? "text-sky-400" : s < 500 ? "text-amber-400" : "text-red-400");
const METHOD_TONE: Record<string, string> = { GET: "text-emerald-400", POST: "text-sky-400", PUT: "text-amber-400", PATCH: "text-amber-300", DELETE: "text-red-400" };
const size = (n: number) => (n < 1024 ? t("apiClient.bytes", { n }) : t("apiClient.kilobytes", { n: (n / 1024).toFixed(1) }));
</script>

<template>
  <div class="flex h-full min-h-0">
    <aside class="flex w-72 shrink-0 flex-col border-r">
      <form class="flex flex-col gap-1.5 border-b p-2" @submit.prevent="source.trim() && store.loadApi(source.trim())">
        <Input v-model="source" class="h-8 font-mono text-xs" :placeholder="t('apiClient.sourcePlaceholder')" />
        <Button type="submit" size="sm" variant="outline" :disabled="!source.trim()">{{ t("apiClient.loadSpec") }}</Button>
        <p class="text-[0.6875rem] text-muted-foreground">{{ t("apiClient.specHint") }}</p>
      </form>
      <template v-if="loaded">
        <div class="border-b px-3 py-2">
          <p class="truncate text-sm font-medium">{{ loaded.spec.title }} <span class="text-xs text-muted-foreground">{{ loaded.spec.version }}</span></p>
          <Input v-model="filter" class="mt-1.5 h-7 text-xs" :placeholder="t('apiClient.filterPlaceholder')" />
        </div>
        <nav class="min-h-0 flex-1 overflow-y-auto pb-2">
          <div v-for="[tag, ops] in groups" :key="tag">
            <p class="px-3 pt-2 text-[0.6875rem] uppercase tracking-wide text-muted-foreground">{{ tag }}</p>
            <button
              v-for="o in ops"
              :key="o.id"
              type="button"
              :class="cn('flex w-full items-center gap-2 px-3 py-1 text-left text-xs hover:bg-accent/50', op?.id === o.id && 'bg-accent hover:bg-accent', o.deprecated && 'opacity-60')"
              :title="o.summary"
              @click="pick(o)"
            >
              <span :class="cn('w-12 shrink-0 font-mono text-[0.625rem] font-semibold', METHOD_TONE[o.method] ?? 'text-muted-foreground')">{{ o.method }}</span>
              <span class="truncate font-mono" :class="o.deprecated && 'line-through'">{{ o.path }}</span>
            </button>
          </div>
        </nav>
      </template>
      <div v-else class="min-h-0 flex-1 overflow-y-auto">
        <p class="px-3 pt-3 text-[0.6875rem] uppercase tracking-wide text-muted-foreground">{{ t("apiClient.history") }}</p>
        <p v-if="!history.length" class="px-3 py-2 text-xs text-muted-foreground">{{ t("apiClient.noRequests") }}</p>
        <button v-for="(h, i) in history" :key="i" type="button" class="flex w-full items-center gap-2 px-3 py-1 text-left text-xs hover:bg-accent/50" @click="replay(h)">
          <span :class="cn('w-12 shrink-0 font-mono text-[0.625rem] font-semibold', METHOD_TONE[h.method] ?? '')">{{ h.method }}</span>
          <span class="truncate font-mono">{{ h.url.replace(/^https?:\/\//, "") }}</span>
          <span v-if="h.status" :class="cn('ml-auto text-[0.625rem]', tone(h.status))">{{ h.status }}</span>
        </button>
      </div>
    </aside>

    <section class="flex min-w-0 flex-1 flex-col overflow-y-auto">
      <div class="flex flex-col gap-3 border-b p-3">
        <div v-if="loaded" class="flex items-center gap-2 text-xs">
          <span class="text-muted-foreground">{{ t("apiClient.server") }}</span>
          <Input v-model="origin" class="h-7 font-mono text-xs" placeholder="http://127.0.0.1:3000" />
          <span v-if="loaded.spec.servers[0]" class="shrink-0 text-muted-foreground">+ {{ loaded.spec.servers[0].replace(/^https?:\/\/[^/]+/, "") || "/" }}</span>
        </div>
        <form class="flex gap-2" @submit.prevent="send">
          <SelectMenu v-model="method" class="h-9 font-mono" :options="['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].map((m) => ({ value: m, label: m }))" />
          <Input v-model="url" class="h-9 font-mono text-xs" placeholder="http://127.0.0.1:3000/hello" />
          <Button type="submit" :disabled="busy || !url.trim()"><Loader2 v-if="busy" class="size-4 animate-spin" /><Send v-else class="size-4" /> {{ t("apiClient.send") }}</Button>
        </form>
        <p v-if="op && buildUrl('', op, values).missing.length" class="text-xs text-amber-300">{{ t("apiClient.missingPathParams", { names: buildUrl("", op, values).missing.join(", ") }) }}</p>

        <div v-if="op?.params.length" class="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1.5 text-xs">
          <template v-for="p in op.params" :key="paramKey(p)">
            <label class="flex items-center gap-1.5 font-mono"><Badge variant="outline" class="text-[0.5625rem]">{{ p.in }}</Badge>{{ p.name }}<span v-if="p.required" class="text-red-400">*</span><span class="text-muted-foreground">{{ p.type }}</span></label>
            <Input v-model="values[paramKey(p)]" class="h-7 font-mono text-xs" />
          </template>
        </div>
        <div class="flex flex-col gap-1.5">
          <div v-for="(h, i) in headers" :key="i" class="flex gap-2">
            <Input v-model="h.name" class="h-7 w-40 font-mono text-xs" :placeholder="t('apiClient.headerPlaceholder')" />
            <Input v-model="h.value" class="h-7 font-mono text-xs" :placeholder="t('apiClient.headerValuePlaceholder')" />
            <Button type="button" size="icon" variant="ghost" class="size-7" @click="headers.splice(i, 1)"><Trash2 class="size-3.5" /></Button>
          </div>
          <Button type="button" size="sm" variant="ghost" class="self-start" @click="headers.push({ name: '', value: '' })"><Plus class="size-3.5" /> {{ t("apiClient.addHeader") }}</Button>
        </div>
        <Textarea v-if="method !== 'GET' && method !== 'HEAD'" v-model="body" rows="6" class="font-mono text-xs" :placeholder="t('apiClient.bodyPlaceholder')" />
        <p class="text-[0.6875rem] text-muted-foreground">{{ t("apiClient.localOnly") }}</p>
      </div>

      <div class="flex min-h-0 flex-1 flex-col gap-2 p-3">
        <p v-if="!out" class="text-sm text-muted-foreground">{{ t("apiClient.responseHere") }}</p>
        <p v-else-if="out.error" class="rounded border border-red-500/40 bg-red-500/10 p-3 text-sm text-red-300">{{ out.error }}</p>
        <template v-else-if="out.result">
          <div class="flex flex-wrap items-center gap-3 text-sm">
            <span :class="cn('font-mono text-base font-semibold', tone(out.result.status))">{{ out.result.status }} {{ out.result.statusText }}</span>
            <span class="text-xs text-muted-foreground">{{ out.result.ms }} ms · {{ size(out.result.size) }}</span>
            <button type="button" class="ml-auto text-xs text-muted-foreground underline" @click="showHeaders = !showHeaders">{{ t(showHeaders ? "apiClient.hideHeaders" : "apiClient.showHeaders", { count: out.result.headers.length }) }}</button>
          </div>
          <dl v-if="showHeaders" class="grid grid-cols-[auto_1fr] gap-x-3 rounded border p-2 font-mono text-[0.6875rem]">
            <template v-for="h in out.result.headers" :key="h.name + h.value"><dt class="text-muted-foreground">{{ h.name }}</dt><dd class="break-all">{{ h.value }}</dd></template>
          </dl>
          <p v-if="out.result.binary" class="text-sm text-muted-foreground">{{ t("apiClient.binary") }}</p>
          <p v-if="out.result.truncated" class="text-xs text-amber-300">{{ t("apiClient.truncated") }}</p>
          <pre v-if="!out.result.binary" class="min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-words rounded border bg-muted/30 p-3 font-mono text-xs">{{ pretty?.text || t("apiClient.emptyBody") }}</pre>
        </template>
      </div>
    </section>
  </div>
</template>
