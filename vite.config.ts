/**
 * Vite build entry for the Tauri desktop renderer.
 *
 * Tauri loads the dev server during development and the static dist folder in
 * packaged builds, so this config keeps the React bundle browser-only.
 */

import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": "/src",
    },
  },
  server: {
    host: "127.0.0.1",
    port: 5179,
    strictPort: true,
  },
});
