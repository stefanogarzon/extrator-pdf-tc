import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig(({ command }) => ({
  base: "./",
  // The dev server needs inline scripts for hot reload; the build keeps the strict policy.
  plugins: [
    react(),
    {
      name: "dev-csp",
      transformIndexHtml: (html: string) =>
        command === "serve" ? html.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, "") : html,
    },
  ],
  server: { host: "127.0.0.1" },
  preview: { host: "127.0.0.1", port: 4319, strictPort: true },
  test: { include: ["tests/unit/**/*.test.ts"] },
}));
