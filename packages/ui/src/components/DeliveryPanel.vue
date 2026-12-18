<script setup lang="ts">
import { buildPrBody, describeGate, type DeliveryItem } from "@maalem/protocol";
import { ArrowDown, ArrowUp, GitMerge, History, GitPullRequest, RefreshCw, Upload } from "@lucide/vue";
import { computed, onMounted, reactive, watch } from "vue";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { useMaalem } from "@/stores/maalem";

const props = defineProps<{ taskId: string; taskTitle: string }>();
const store = useMaalem();
const items = computed(() => store.delivery[props.taskId] ?? []);
const sessionIds = computed(() => [...new Set(items.value.map((i) => i.session))]);
const key = (i: DeliveryItem) => `${i.session}/${i.mount}`;
const form = reactive<Record<string, { message: string; title: string; body: string; ignoreOrder: boolean; open: string; override: string }>>({});
const f = (i: DeliveryItem) =>
  (form[key(i)] ??= { message: "", title: props.taskTitle, body: "", ignoreOrder: false, open: "", override: "" });

const refresh = () => store.inspectDelivery(props.taskId);
onMounted(refresh);
watch(() => props.taskId, refresh);
// the diff of a running session moves under our feet: re-read when a session changes state
watch(() => store.sessions.map((s) => `${s.id}:${s.state}`).join(), () => refresh());

function move(sid: string, by: number) {
  const ids = [...sessionIds.value];
  const i = ids.indexOf(sid);
  const j = i + by;
  if (j < 0 || j >= ids.length) return;
  [ids[i], ids[j]] = [ids[j]!, ids[i]!];
  store.setTaskOrder(props.taskId, ids);
}
const title = (sid: string) => store.sessionLabel(sid);
const STATE = { open: "à livrer", pushed: "poussé", pr: "PR ouverte", merged: "fusionné" } as const;

function commit(i: DeliveryItem) {
  store.deliver({ t: "delivery_commit", session: i.session, mount: i.mount, message: f(i).message });
  f(i).open = "";
}
const push = (i: DeliveryItem) => store.deliver({ t: "delivery_push", session: i.session, mount: i.mount, remote: i.remote ?? i.remotes[0] });
function pr(i: DeliveryItem) {
  store.deliver({ t: "delivery_pr", session: i.session, mount: i.mount, title: f(i).title, body: f(i).body, ignoreOrder: f(i).ignoreOrder || undefined });
  f(i).open = "";
}
function merge(i: DeliveryItem) {
  store.deliver({ t: "delivery_merge", session: i.session, mount: i.mount, message: f(i).message || `Merge ${i.branch}`, ignoreOrder: f(i).ignoreOrder || undefined, ...(f(i).override.trim() ? { override: f(i).override.trim() } : {}) });
  f(i).open = "";
}
/** What the workspace's checks say about merging this item (null when they are not required or all green). */
const gate = (i: DeliveryItem) => {
  if (!store.requireChecks) return null;
  const g = store.gateFor(i.session, i.mount);
  return g.ok ? null : describeGate(g);
};
/** Fills the pull request description from what the session's log says happened. */
function fillBody(i: DeliveryItem) {
  const task = store.taskOf(store.sessions.find((s) => s.id === i.session)?.taskId);
  f(i).body = buildPrBody({ title: props.taskTitle, description: task?.description, sessions: [{ title: store.sessionLabel(i.session), events: store.events[i.session] ?? [] }] }, (id) => store.userName(id));
}
const toggle = (i: DeliveryItem, what: string) => {
  const x = f(i);
  x.open = x.open === what ? "" : what;
  if (what === "commit" && !x.message) x.message = props.taskTitle;
};
</script>

<template>
  <section class="flex flex-col gap-3">
    <div class="flex items-center gap-2">
      <h3 class="text-sm font-medium">Livraison</h3>
      <Button size="icon" variant="ghost" class="ml-auto size-7" title="Relire l'état git" @click="refresh"><RefreshCw class="size-3.5" /></Button>
    </div>
    <p class="text-xs text-muted-foreground">
      Ordre d'atterrissage des sessions (le back avant le front, par exemple), puis pour chaque dépôt : commit, push, pull request ou fusion locale. Chaque étape est une action de votre part,
      jamais celle d'un agent. Une PR ouverte compte comme livrée pour la suite de l'ordre.
    </p>
    <p v-if="!items.length" class="rounded border border-dashed p-3 text-xs text-muted-foreground">Aucune session de cette tâche n'a de dépôt monté.</p>

    <div v-for="sid in sessionIds" :key="sid" class="rounded-lg border">
      <div class="flex items-center gap-2 border-b px-3 py-2 text-sm">
        <span class="font-mono text-xs text-muted-foreground">#{{ (items.find((i) => i.session === sid)?.rank ?? 0) + 1 }}</span>
        <span class="min-w-0 truncate font-medium">{{ title(sid) }}</span>
        <div class="ml-auto flex">
          <Button size="icon" variant="ghost" class="size-7" title="Plus tôt" :disabled="sessionIds[0] === sid" @click="move(sid, -1)"><ArrowUp class="size-3.5" /></Button>
          <Button size="icon" variant="ghost" class="size-7" title="Plus tard" :disabled="sessionIds.at(-1) === sid" @click="move(sid, 1)"><ArrowDown class="size-3.5" /></Button>
        </div>
      </div>

      <div v-for="i in items.filter((x) => x.session === sid)" :key="key(i)" class="flex flex-col gap-2 border-b p-3 last:border-b-0">
        <div class="flex flex-wrap items-center gap-2 text-sm">
          <span class="font-medium">{{ i.mount }}</span>
          <code class="rounded bg-muted px-1 text-xs">{{ i.branch }}</code>
          <span class="text-xs text-muted-foreground">→ {{ i.target || "?" }}</span>
          <Badge :variant="i.state === 'open' ? 'outline' : 'secondary'" class="text-[10px]">{{ STATE[i.state] }}</Badge>
          <Badge v-if="i.mergeable === 'conflict'" variant="destructive" class="text-[10px]">conflit avec {{ i.target }}</Badge>
          <span class="ml-auto text-xs text-muted-foreground">
            {{ i.dirty ? `${i.changedFiles} fichier(s) non commités` : "propre" }} · {{ i.ahead }} commit(s)
          </span>
        </div>

        <p v-if="i.blockedBy.length" class="rounded border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-xs text-amber-300">
          Doit passer après : {{ [...new Set(i.blockedBy.map((b) => title(b.session)))].join(", ") }}.
          <label class="ml-2 inline-flex cursor-pointer items-center gap-1"><input v-model="f(i).ignoreOrder" type="checkbox" class="accent-primary" /> ignorer l'ordre</label>
        </p>
        <p v-if="i.busy" class="text-xs text-sky-300">L'agent travaille : les actions git reprennent à la fin de son tour.</p>
        <a v-if="i.prUrl" :href="i.prUrl" target="_blank" rel="noopener noreferrer" class="flex items-center gap-1 text-xs text-sky-300 underline"><GitPullRequest class="size-3.5" /> {{ i.prUrl }}</a>
        <p v-if="i.mergedInto" class="flex items-center gap-1 text-xs text-emerald-300"><GitMerge class="size-3.5" /> fusionné dans {{ i.mergedInto }} du dépôt source</p>

        <div v-if="i.state !== 'merged'" class="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" :disabled="i.busy || !i.dirty" @click="toggle(i, 'commit')">Commit…</Button>
          <Button size="sm" variant="outline" :disabled="i.busy || i.dirty || !i.ahead || !i.remotes.length || i.state === 'pr'" :title="i.remotes.length ? '' : 'Aucun remote configuré'" @click="push(i)">
            <Upload class="size-3.5" /> Push {{ i.remotes[0] ?? "" }}
          </Button>
          <Button size="sm" variant="outline" :disabled="i.busy || i.state !== 'pushed'" @click="toggle(i, 'pr')"><GitPullRequest class="size-3.5" /> Pull request…</Button>
          <Button size="sm" variant="outline" :disabled="i.busy || i.dirty || !i.ahead || i.mergeable === 'conflict' || !!i.mergeBlocked" :title="i.mergeBlocked ?? ''" @click="toggle(i, 'merge')">
            <GitMerge class="size-3.5" /> Fusion locale…
          </Button>
        </div>
        <p v-if="i.mergeBlocked && i.ahead && !i.dirty" class="text-xs text-muted-foreground">Fusion locale impossible : {{ i.mergeBlocked }}.</p>

        <div v-if="f(i).open === 'commit'" class="flex flex-col gap-2">
          <p class="text-xs text-muted-foreground">Tout le contenu du worktree (hors .gitignore) sera commité sur {{ i.branch }}. Relisez l'onglet Diff de la session avant.</p>
          <Textarea v-model="f(i).message" rows="2" placeholder="Message de commit" class="text-xs" />
          <Button size="sm" class="self-start" :disabled="!f(i).message.trim()" @click="commit(i)">Commiter</Button>
        </div>
        <div v-if="f(i).open === 'pr'" class="flex flex-col gap-2">
          <Input v-model="f(i).title" placeholder="Titre" class="h-8 text-xs" />
          <Textarea v-model="f(i).body" rows="4" placeholder="Description (ex. « Dépend de la PR du back »)" class="text-xs" />
          <Button size="sm" variant="outline" class="self-start" title="Qui a demandé, autorisé, vérifié quoi : écrit à partir du journal de la session" @click="fillBody(i)"><History class="size-3.5" /> Remplir depuis l'historique</Button>
          <Button size="sm" class="self-start" :disabled="!f(i).title.trim()" @click="pr(i)">Ouvrir la PR vers {{ i.target }}</Button>
        </div>
        <div v-if="f(i).open === 'merge'" class="flex flex-col gap-2">
          <p class="text-xs text-muted-foreground">Fusionne {{ i.branch }} dans {{ i.target }} <em>du dépôt source</em> (merge commit, sans fast-forward). Ce dépôt doit être propre.</p>
          <Input v-model="f(i).message" :placeholder="`Merge ${i.branch}`" class="h-8 text-xs" />
          <p v-if="gate(i)" class="rounded border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-xs text-amber-200">Les vérifications ne sont pas au vert — {{ gate(i) }}.</p>
          <Input v-if="gate(i) && store.isAdmin" v-model="f(i).override" placeholder="Raison pour fusionner malgré tout (journalisée)" class="h-8 text-xs" />
          <p v-else-if="gate(i)" class="text-xs text-muted-foreground">Seul un admin peut fusionner sans vérifications au vert.</p>
          <Button size="sm" :class="cn('self-start')" :disabled="!!gate(i) && (!store.isAdmin || f(i).override.trim().length < 3)" @click="merge(i)">{{ gate(i) ? "Fusionner malgré tout" : "Fusionner" }} dans {{ i.target }}</Button>
        </div>
      </div>
    </div>
  </section>
</template>
