import { defineConfig, devices } from '@playwright/test';

// The tests load the repository as it is, one script per module. With
// E2E_ROOT=dist they load the built site instead (run
// `node scripts/build-site.js` first), where the app is the one bundled
// script that ships. CI runs them that way. `npm run test:e2e:dist` does
// both: its name says so here, as Windows can't set E2E_ROOT in the command.
const root = process.env.E2E_ROOT || (process.env.npm_lifecycle_event === 'test:e2e:dist' ? 'dist' : '.');

// Several checkouts on one machine each start their own server: give each
// its own port (E2E_PORT=3347 npx playwright test), or one tests the other's
// files.
const port = Number(process.env.E2E_PORT) || 3300;

// The website runs in Chrome, Safari and on phones; the iPhone, iPad and
// Android apps are the same page in the system's web view (WebKit on Apple
// devices, Chromium on Android). Each project is one of those.
// Run one with --project, e.g. `npx playwright test --project=iphone`.
export default defineConfig({
  testDir: './e2e',
  timeout: 60000,
  expect: { timeout: 15000 },
  retries: 1,
  use: {
    baseURL: `http://localhost:${port}/app/`,
    headless: true,
    screenshot: 'only-on-failure',
    serviceWorkers: 'block',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
    { name: 'iphone', use: { ...devices['iPhone 15'] } },
    { name: 'ipad', use: { ...devices['iPad Pro 11'] } },
    { name: 'android', use: { ...devices['Pixel 7'] } },
  ],
  webServer: {
    // One version, not the newest there is on the day of the test.
    command: `npx --yes --prefer-offline serve@14.2.8 ${root} -l ${port} --no-clipboard`,
    port,
    reuseExistingServer: true,
  },
});
