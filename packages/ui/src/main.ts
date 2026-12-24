import { createPinia } from "pinia";
import { createApp } from "vue";
import App from "./App.vue";
import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import "vue-sonner/style.css";
import "./style.css";

import { i18n } from "./i18n";
import { followKeyboard } from "./lib/keyboard";
import { followTitleBar } from "./lib/titlebar";

followTitleBar();
followKeyboard();
createApp(App).use(createPinia()).use(i18n).mount("#app");
