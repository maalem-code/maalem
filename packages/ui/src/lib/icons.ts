import { Bot, Boxes, Database, FolderTree, GitBranch, GitMerge, GitPullRequest, Globe, ListChecks, MessagesSquare, Package, Puzzle, Rocket, Search, Smartphone, Terminal, Workflow, type LucideIcon } from "@lucide/vue";

/** Icons an extension can ask for by name (its UI cannot import the host's icon library). */
const ICONS: Record<string, LucideIcon> = {
  bot: Bot, boxes: Boxes, database: Database, "folder-tree": FolderTree, "git-branch": GitBranch, "git-merge": GitMerge, "git-pull-request": GitPullRequest, globe: Globe,
  "list-checks": ListChecks, "messages-square": MessagesSquare, package: Package, puzzle: Puzzle, rocket: Rocket, search: Search, smartphone: Smartphone, terminal: Terminal, workflow: Workflow,
};
export const iconFor = (name?: string): LucideIcon => (name && ICONS[name]) || Puzzle;
