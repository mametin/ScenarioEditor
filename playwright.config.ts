import { defineConfig, devices } from '@playwright/test';

// E2E tests run against the static export (`out/`) served locally, the same files GitHub Pages publishes.
// Set E2E_BASE_URL to run them against another server instead, for example the published site:
//   E2E_BASE_URL=https://mametin.github.io/ScenarioEditor/ npm run e2e
const external = process.env.E2E_BASE_URL;
const port = Number(process.env.E2E_PORT ?? 4173);

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: external ?? `http://127.0.0.1:${port}/`,
    viewport: { width: 1440, height: 900 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } }],
  webServer: external ? undefined : {
    command: `npm run build && node e2e/static-server.mjs ${port} out`,
    url: `http://127.0.0.1:${port}/`,
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
  },
});
