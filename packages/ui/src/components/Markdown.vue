<script lang="ts">
import DOMPurify from "dompurify";
import { Marked, type Tokens } from "marked";
import { parseFileLink, type FileLink } from "@/lib/filelink";
import { highlightHtml } from "@/lib/highlight";

// Agent output is untrusted: everything goes through DOMPurify, links are forced to open safely.
if (DOMPurify.isSupported) DOMPurify.addHook("afterSanitizeAttributes", (node) => {
  if (node.tagName !== "A") return;
  // a path is not an address: followed, it would open Maalem a second time, empty. It goes to whoever shows this text (`file`).
  const href = node.getAttribute("href") ?? "";
  if (parseFileLink(href)) node.setAttribute("data-file", href);
  if (node.hasAttribute("data-file")) {
    for (const a of ["href", "target"]) node.removeAttribute(a);
    node.setAttribute("role", "link");
    node.setAttribute("tabindex", "0");
    return;
  }
  node.setAttribute("target", "_blank");
  node.setAttribute("rel", "noopener noreferrer nofollow");
});

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

// Highlighted fences, shared by all messages (bounded).
const cache = new Map<string, string>();
const nameOf = (lang: string | undefined) => (lang ?? "").split(/\s+/)[0]!.toLowerCase();
const keyOf = (lang: string | undefined, code: string) => `${nameOf(lang)}\0${code}`;

const md = new Marked({
  gfm: true,
  renderer: {
    // before the sanitizer, which takes "main.ts:12" for an unknown scheme and drops it
    link({ href, title, tokens }: Tokens.Link) {
      const attr = parseFileLink(href) ? "data-file" : "href";
      return `<a ${attr}="${escapeHtml(href)}"${title ? ` title="${escapeHtml(title)}"` : ""}>${this.parser.parseInline(tokens)}</a>`;
    },
    code({ text, lang }: Tokens.Code) {
      const hit = cache.get(keyOf(lang, text));
      return hit ? `<div class="md-code">${hit}</div>` : `<pre class="md-code"><code>${escapeHtml(text)}</code></pre>`;
    },
  },
});
</script>

<script setup lang="ts">
import { getCurrentInstance, ref, watch } from "vue";

const props = defineProps<{ text: string }>();
const emit = defineEmits<{ file: [link: FileLink] }>();

// nobody to open it (a pull request, a conversation only read): it is text then, not a link that does nothing
const opens = !!getCurrentInstance()?.vnode.props?.onFile;

function follow(e: Event) {
  const href = (e.target as Element).closest?.("a[data-file]")?.getAttribute("data-file");
  const link = href && parseFileLink(href);
  if (link) emit("file", link);
}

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
      const key = keyOf(f.lang, f.text);
      if (!f.lang || cache.has(key)) return;
      const out = await highlightHtml(f.text, nameOf(f.lang));
      if (out) {
        if (cache.size > 500) cache.clear();
        cache.set(key, out);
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
    :class="opens ? '[&_a[data-file]]:cursor-pointer' : '[&_a[data-file]]:no-underline'"
    v-html="html"
    @click="follow"
    @keydown.enter="follow"
  />
</template>
