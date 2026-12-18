import { fileURLToPath, URL } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vitest/config";

const DAEMON = process.env.MAALEM_DAEMON ?? "http://127.0.0.1:4317";

export default defineConfig({
  plugins: [vue(), tailwindcss()],
  test: { environment: "node", include: ["src/**/*.test.ts"], setupFiles: ["src/test-setup.ts"] },
  resolve: { dedupe: ["vue"], alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  server: {
    // In dev the UI runs on :5173 and talks to the daemon through this proxy.
    // The daemon must allow this origin: MAALEM_ALLOWED_ORIGINS=http://localhost:5173
    proxy: {
      "/ws": { target: DAEMON, ws: true, changeOrigin: true },
      "/api": { target: DAEMON, changeOrigin: true },
    },
  },
});
