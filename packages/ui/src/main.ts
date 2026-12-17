import { createPinia } from "pinia";
import { createApp } from "vue";
import App from "./App.vue";
import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import "./style.css";

createApp(App).use(createPinia()).mount("#app");
