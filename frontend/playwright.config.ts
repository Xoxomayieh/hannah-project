import { defineConfig } from "@playwright/test";

/** Browser tests with the API mocked, so they need no backend or network. */
export default defineConfig({
  testDir: "e2e",
  testMatch: "*.e2e.ts",
  fullyParallel: true,
  workers: 3,
  // The intro preloads video frames, for up to 6 seconds, before anything shows.
  expect: { timeout: 15_000 },
  use: { baseURL: "http://localhost:5199", channel: "chrome", viewport: { width: 1366, height: 768 } },
  webServer: { command: "npm run build && npm run preview -- --port 5199 --strictPort", url: "http://localhost:5199" },
});
