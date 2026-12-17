import { defineUiExtension } from "@maalem/ext-api";
import GitPanel from "./GitPanel.vue";

export default defineUiExtension({
  id: "git",
  activate(api) {
    api.previewTab({ id: "git", label: "Git", component: GitPanel, order: 20 });
  },
});
