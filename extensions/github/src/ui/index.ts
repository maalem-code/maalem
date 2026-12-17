import { defineUiExtension } from "@maalem/ext-api";
import { ForgePanel } from "@maalem/ext-forge/ui";

export default defineUiExtension({
  id: "github",
  activate(api) {
    api.previewTab({ id: "github", label: "GitHub", component: ForgePanel, order: 30 });
  },
});
