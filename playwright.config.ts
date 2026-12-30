import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: true,
  workers: 3,
  timeout: 40_000,
  use: { baseURL: "http://127.0.0.1:4319" },
  webServer: { command: "pnpm exec vite preview", url: "http://127.0.0.1:4319", reuseExistingServer: false },
});
