import { defineConfig, devices } from "@playwright/test";

// E2E_BASE_URL points the same tests at a deployed copy (see .github/workflows).
// E2E_CHANNEL=chrome uses the browser already on this computer.
const remote = process.env.E2E_BASE_URL;
const port = 3100;
const channel = process.env.E2E_CHANNEL || undefined;

export default defineConfig({
  testDir: "tests/e2e",
  timeout: 45_000,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : 4,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: { baseURL: remote ?? `http://localhost:${port}`, channel, screenshot: "only-on-failure" },
  projects: [
    { name: "desktop", use: { viewport: { width: 1440, height: 900 } } },
    { name: "android-phone", use: { ...devices["Pixel 7"] }, testMatch: /devices/ },
    // iPhone and iPad sizes in Chromium. Safari itself still needs a real device.
    { name: "iphone-size", use: { ...devices["iPhone SE (3rd gen)"], browserName: "chromium", defaultBrowserType: "chromium" }, testMatch: /devices/ },
    { name: "ipad-size", use: { ...devices["iPad Mini"], browserName: "chromium", defaultBrowserType: "chromium" }, testMatch: /devices/ },
  ],
  webServer: remote ? undefined : { command: `npx next start -p ${port}`, url: `http://localhost:${port}/api/health`, reuseExistingServer: !process.env.CI, timeout: 60_000 },
});
