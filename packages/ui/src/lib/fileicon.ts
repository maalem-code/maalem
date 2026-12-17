import { File, FileCode, FileJson, FileText, FileType, Image, Lock, Settings, Terminal, type LucideIcon } from "@lucide/vue";

/** An icon and a colour for a file, by name or extension: enough to tell the kinds apart at a glance, as the editor's explorer does. */
export function fileIcon(name: string): { icon: LucideIcon; color: string } {
  const n = name.toLowerCase();
  const ext = n.includes(".") ? n.slice(n.lastIndexOf(".") + 1) : "";
  if (/^(bun\.lockb?|package-lock\.json|yarn\.lock|pnpm-lock\.yaml|cargo\.lock)$/.test(n)) return { icon: Lock, color: "text-muted-foreground/70" };
  if (/^(dockerfile|makefile)$/.test(n) || ["sh", "zsh", "bash"].includes(ext)) return { icon: Terminal, color: "text-emerald-400" };
  if (n.startsWith(".") || /(config|rc)\.(js|ts|json|cjs|mjs)$/.test(n) || ["toml", "yaml", "yml", "ini", "env"].includes(ext)) return { icon: Settings, color: "text-muted-foreground" };
  switch (ext) {
    case "ts":
    case "tsx":
      return { icon: FileCode, color: "text-sky-400" };
    case "js":
    case "jsx":
    case "mjs":
    case "cjs":
      return { icon: FileCode, color: "text-yellow-400" };
    case "vue":
      return { icon: FileCode, color: "text-emerald-400" };
    case "py":
      return { icon: FileCode, color: "text-blue-400" };
    case "rs":
    case "go":
    case "c":
    case "h":
    case "cpp":
    case "java":
    case "kt":
    case "swift":
      return { icon: FileCode, color: "text-orange-400" };
    case "json":
      return { icon: FileJson, color: "text-yellow-300" };
    case "md":
    case "mdx":
    case "txt":
      return { icon: FileText, color: "text-sky-300" };
    case "css":
    case "scss":
    case "html":
      return { icon: FileType, color: "text-fuchsia-400" };
    case "png":
    case "jpg":
    case "jpeg":
    case "gif":
    case "svg":
    case "webp":
    case "ico":
      return { icon: Image, color: "text-purple-400" };
    default:
      return { icon: File, color: "text-muted-foreground" };
  }
}
