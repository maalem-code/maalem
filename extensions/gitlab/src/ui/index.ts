import { defineUiExtension } from "@maalem/ext-api";
import { ForgePanel } from "@maalem/ext-forge/ui";

export default defineUiExtension({
  id: "gitlab",
  activate(api) {
    api.previewTab({ id: "gitlab", label: "GitLab", component: ForgePanel, order: 31 });
  },
});
