import { defineConfig } from '@playwright/test';

// The tests load the repository as it is, one script per module. With
// E2E_ROOT=dist they load the built site instead (run
// `node scripts/build-site.js` first), where the app is the one bundled
// script that ships. CI runs them that way.
const root = process.env.E2E_ROOT || '.';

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
    command: `npx serve ${root} -l 3300 --no-clipboard`,
    port: 3300,
    reuseExistingServer: true,
  },
});
