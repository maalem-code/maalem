import { createForgeExtension } from "@maalem/ext-forge";
import { defineExtension } from "@maalem/ext-api";
import { defaultOptions, gitlabAdapter } from "./adapter.js";

let hosts: string[] = [];

// The adapter needs this extension's config (self-hosted hosts), which only exists at activation.
const forge = createForgeExtension({
  id: "gitlab",
  name: "GitLab",
  version: "0.1.0",
  description: "Merge requests of the workspace repositories hosted on GitLab: follow, comment (also on lines), review, approve, merge. Needs GITLAB_TOKEN in the daemon's environment.",
  adapter: gitlabAdapter(defaultOptions(() => hosts)),
});

export default defineExtension({
  ...forge,
  activate(ctx) {
    const configured = ctx.config.hosts;
    hosts = Array.isArray(configured) ? configured.filter((h): h is string => typeof h === "string").map((h) => h.toLowerCase()) : [];
    return forge.activate(ctx);
  },
});
