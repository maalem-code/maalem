import { defineUiExtension } from "@maalem/ext-api";
import { ForgePanel } from "@maalem/ext-forge/ui";

export default defineUiExtension({
  id: "github",
  activate(api) {
    api.activityItem({ id: "github", label: "GitHub", icon: "git-pull-request", view: ForgePanel, order: 30 });
  },
});
