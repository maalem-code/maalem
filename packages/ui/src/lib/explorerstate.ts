import { reactive, ref } from "vue";

/** What the person opened and typed in the explorer. The panel shows one part at a time: a part that comes back is as it was left. */
/** Folders open in each session's worktree. */
export const sessionDirs = ref<Record<string, Set<string>>>({});
export const openRepos = ref(new Set<string>());
/** Folders open in each repository. */
export const openDirs = ref<Record<string, Set<string>>>({});
/** The page that recovers sessions: one looks at a session and comes back to what was ticked. */
export const recovering = reactive({ query: "", period: "", picked: new Set<string>(), unfolded: new Set<string>() });
const search = () => ({ query: "", regex: false, caseSensitive: false, wholeWord: false, include: "", exclude: "", details: false });
export const searches = reactive({ session: search(), repos: search() });
