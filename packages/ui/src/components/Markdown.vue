<script setup lang="ts">
import DOMPurify from "dompurify";
import { Marked, type Tokens } from "marked";
import { ref, watch } from "vue";
import { highlightHtml, resolveLang } from "@/lib/highlight";

const props = defineProps<{ text: string }>();

// Agent output is untrusted: everything goes through DOMPurify, links are forced to open safely.
DOMPurify.addHook("afterSanitizeAttributes", (node) => {
  if (node.tagName === "A") {
    node.setAttribute("target", "_blank");
    node.setAttribute("rel", "noopener noreferrer nofollow");
  }
});

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

// Highlighted fences, shared by all messages (bounded).
const cache = new Map<string, string>();
const keyOf = (lang: string, code: string) => `${lang}\0${code}`;

const md = new Marked({
  gfm: true,
  renderer: {
    code({ text, lang }: Tokens.Code) {
      const l = resolveLang((lang ?? "").split(/\s+/)[0]);
      const hit = l ? cache.get(keyOf(l, text)) : undefined;
      return hit ? `<div class="md-code">${hit}</div>` : `<pre class="md-code"><code>${escapeHtml(text)}</code></pre>`;
    },
  },
});

const html = ref("");
let version = 0;

async function render(text: string) {
  const v = ++version;
  const tokens = md.lexer(text);
  html.value = DOMPurify.sanitize(md.parser(tokens)); // immediate, plain code blocks
  const fences = tokens.filter((t): t is Tokens.Code => t.type === "code");
  let upgraded = false;
  await Promise.all(
    fences.map(async (f) => {
      const l = resolveLang((f.lang ?? "").split(/\s+/)[0]);
      if (!l || cache.has(keyOf(l, f.text))) return;
      const out = await highlightHtml(f.text, l);
      if (out) {
        if (cache.size > 500) cache.clear();
        cache.set(keyOf(l, f.text), out);
        upgraded = true;
      }
    }),
  );
  if (upgraded && v === version) html.value = DOMPurify.sanitize(md.parser(tokens));
}

watch(() => props.text, render, { immediate: true });
</script>

<template>
  <div
    class="prose prose-sm prose-invert max-w-none prose-p:my-1.5 prose-p:leading-[1.55] prose-ul:my-1.5 prose-ol:my-1.5 prose-li:my-0 prose-li:leading-[1.5] prose-headings:mb-1 prose-headings:mt-3 prose-hr:my-3 prose-blockquote:my-2 prose-code:before:content-none prose-code:after:content-none prose-pre:p-0 prose-pre:bg-transparent [&_.md-code]:my-2 [&_.md-code_pre]:overflow-x-auto [&_.md-code_pre]:rounded-md [&_.md-code_pre]:border [&_.md-code_pre]:p-3 [&_.md-code_pre]:text-xs [&_:not(pre)>code]:rounded [&_:not(pre)>code]:bg-muted [&_:not(pre)>code]:px-1 [&_:not(pre)>code]:py-0.5 [&_:not(pre)>code]:text-[0.85em]"
    v-html="html"
  />
</template>
