<script setup lang="ts">
import { GitBranch, Play } from "@lucide/vue";
import { onMounted, ref, watch } from "vue";
import Composer from "@/components/Composer.vue";
import CodeView from "@/components/CodeView.vue";
import DiffView from "@/components/DiffView.vue";
import LoginView from "@/components/LoginView.vue";
import TeamView from "@/components/TeamView.vue";
import PreviewView from "@/components/PreviewView.vue";
import RepoBrowser from "@/components/RepoBrowser.vue";
import WorkspaceView from "@/components/WorkspaceView.vue";
import WorkspaceWelcome from "@/components/WorkspaceWelcome.vue";
import SessionSidebar from "@/components/SessionSidebar.vue";
import TaskView from "@/components/TaskView.vue";
import StateBadge from "@/components/StateBadge.vue";
import TranscriptView from "@/components/TranscriptView.vue";
import { Button } from "@/components/ui/button";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import ContextMenu from "@/components/ContextMenu.vue";
import { Toaster } from "@/components/ui/sonner";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useMaalem } from "@/stores/maalem";

const store = useMaalem();
const tab = ref<"transcript" | "review" | "code" | "preview">("transcript");

onMounted(() => store.init());
// The Review tab follows the agent: refresh on open and whenever the session changes.
watch(tab, (t) => {
  if (t === "review") store.refreshDiff();
  if (t === "code") store.loadFiles();
});
</script>

<template>
  <div class="h-screen bg-background text-foreground">
    <Toaster position="top-right" />
    <ContextMenu />
    <div v-if="store.auth === 'checking'" class="grid h-full place-items-center text-sm text-muted-foreground">…</div>
    <LoginView v-else-if="store.auth === 'anonymous'" />
    <ResizablePanelGroup v-else direction="horizontal">
      <ResizablePanel :default-size="24" :min-size="16" :max-size="40"><SessionSidebar /></ResizablePanel>
      <ResizableHandle with-handle />
      <ResizablePanel :default-size="76">
        <TeamView v-if="store.view.kind === 'team'" />
        <WorkspaceWelcome v-else-if="!store.workspaces.length" />
        <RepoBrowser v-else-if="store.view.kind === 'repo'" :key="store.view.id" :id="store.view.id" />
        <WorkspaceView v-else-if="store.view.kind === 'workspace'" />
        <TaskView v-else-if="store.view.kind === 'task'" />
        <main v-else-if="store.selected" class="flex h-full min-h-0 flex-col">
          <header class="flex min-w-0 items-center gap-3 border-b px-3 py-1.5">
            <Tabs v-model="tab" class="shrink-0">
              <TabsList class="h-8">
                <TabsTrigger value="transcript">Transcript</TabsTrigger>
                <TabsTrigger value="review">Review</TabsTrigger>
                <TabsTrigger value="code">Code</TabsTrigger>
                <TabsTrigger value="preview">Aperçu</TabsTrigger>
              </TabsList>
            </Tabs>
            <!-- everything on the right gives way before it can overlap the tabs -->
            <div class="ml-auto flex min-w-0 items-center justify-end gap-2 overflow-hidden">
              <span v-if="store.selected.createdBy" class="hidden truncate text-xs text-muted-foreground xl:inline">par {{ store.userName(store.selected.createdBy) }}</span>
              <StateBadge :state="store.selected.state" class="shrink-0" />
              <span class="flex min-w-0 items-center gap-1 font-mono text-xs" :title="store.selected.cwd">
                <GitBranch class="size-3 shrink-0" /><span class="truncate">{{ store.selected.mounts[0]?.branch }}</span>
                <span v-if="store.selected.mounts.length > 1" class="hidden truncate 2xl:inline"> · {{ store.selected.mounts.map((m) => m.name).join(" + ") }}</span>
              </span>
              <Button v-if="store.selected.resumable" size="sm" variant="outline" class="h-7 shrink-0" @click="store.resume()">
                <Play class="size-3.5" /> Reprendre
              </Button>
            </div>
          </header>
          <div class="min-h-0 flex-1">
            <TranscriptView v-show="tab === 'transcript'" />
            <DiffView v-show="tab === 'review'" />
            <CodeView v-if="tab === 'code'" />
            <PreviewView v-if="tab === 'preview'" :key="store.selectedId ?? undefined" />
          </div>
          <Composer />
        </main>
        <div v-else class="grid h-full place-items-center text-sm text-muted-foreground">Créez ou sélectionnez une session.</div>
      </ResizablePanel>
    </ResizablePanelGroup>
  </div>
</template>
