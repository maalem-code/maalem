import { createPinia } from "pinia";
import { createApp } from "vue";
import App from "./App.vue";
import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import "./style.css";

import { i18n } from "./i18n";

createApp(App).use(createPinia()).use(i18n).mount("#app");
