import { defineUiExtension } from "@maalem/ext-api";
import TerminalPanel from "./TerminalPanel.vue";

export default defineUiExtension({
  id: "terminal",
  activate(api) {
    api.previewTab({ id: "terminal", label: "Terminal", component: TerminalPanel, order: 50 });
  },
});
