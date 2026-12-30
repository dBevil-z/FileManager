import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { readFileSync } from "node:fs";

// Keep settings search multilingual without parsing every catalog at startup.
const languageOptions = ["zh-CN", "en", "ja", "de", "fr", "es", "ru", "ko"].map(
  (locale) => {
    const file = new URL(`./src/locales/${locale}.json`, import.meta.url);
    const { name, messages } = JSON.parse(readFileSync(file, "utf8"));
    return { locale, name, label: messages["界面语言"] ?? "界面语言" };
  },
);

export default defineConfig({
  plugins: [react()],
  define: { __LANGUAGE_OPTIONS__: JSON.stringify(languageOptions) },
  server: {
    host: "127.0.0.1",
    port: 1420,
    strictPort: true,
    proxy: { "/api": { target: "http://127.0.0.1:1421", changeOrigin: false } },
    watch: {
      ignored: ["**/src-tauri/**", "**/target/**", "**/.superpowers/**"],
    },
  },
  build: { target: "es2022" },
  clearScreen: false,
});
