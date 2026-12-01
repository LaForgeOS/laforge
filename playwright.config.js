import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  timeout: 60000,
  expect: { timeout: 15000 },
  retries: 1,
  use: {
    baseURL: 'http://localhost:3300/app/',
    headless: true,
    screenshot: 'only-on-failure',
    serviceWorkers: 'block',
  },
  webServer: {
    command: 'npx serve . -l 3300 --no-clipboard',
    port: 3300,
    reuseExistingServer: true,
  },
});
