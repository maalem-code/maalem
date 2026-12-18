import { defineUiExtension } from "@maalem/ext-api";
import GitPanel from "./GitPanel.vue";

export default defineUiExtension({
  id: "git",
  activate(api) {
    api.activityItem({ id: "git", label: "Git", icon: "git-branch", view: GitPanel, order: 20 });
  },
});
