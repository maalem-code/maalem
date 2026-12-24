import { defineUiExtension } from "@maalem/ext-api";
import VmPanel from "./VmPanel.vue";

export default defineUiExtension({
  id: "vm",
  activate(api) {
    api.previewTab({ id: "vm", label: "QEMU", component: VmPanel, order: 45 });
  },
});
