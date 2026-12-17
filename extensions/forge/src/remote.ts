export interface RemoteInfo {
  host: string;
  /** "group/subgroup/project" (GitLab) or "owner/repo" (GitHub), without ".git". */
  path: string;
}

/** `git@host:group/proj.git`, `ssh://git@host:22/group/proj.git`, `https://user@host/group/proj.git`. */
export function parseRemote(url: string): RemoteInfo | null {
  const u = url.trim();
  const scp = /^[\w.-]+@([\w.-]+):(?!\/\/)(.+?)(?:\.git)?\/?$/.exec(u);
  if (scp) return { host: scp[1]!.toLowerCase(), path: scp[2]! };
  try {
    const parsed = new URL(u);
    const path = parsed.pathname.replace(/^\/+|\/+$/g, "").replace(/\.git$/, "");
    return path ? { host: parsed.hostname.toLowerCase(), path } : null;
  } catch {
    return null;
  }
}
