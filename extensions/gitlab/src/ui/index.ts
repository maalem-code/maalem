import { defineUiExtension } from "@maalem/ext-api";
import { ForgePanel } from "@maalem/ext-forge/ui";

export default defineUiExtension({
  id: "gitlab",
  activate(api) {
    api.activityItem({ id: "gitlab", label: "GitLab", icon: "git-merge", view: ForgePanel, order: 31 });
  },
});
