import { defineUiExtension } from "@maalem/ext-api";
import AndroidPanel from "./AndroidPanel.vue";

export default defineUiExtension({
  id: "android",
  activate(api) {
    api.previewTab({ id: "android", label: "Android", component: AndroidPanel, order: 40 });
  },
});
